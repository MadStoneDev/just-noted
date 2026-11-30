// GET    /api/v1/notes/:id  one live note
// PATCH  /api/v1/notes/:id  save content: the same updateNote the web's editor
//                           and offline queue call (CAS on baseVersion; a
//                           background write with conflictCopy; collabState
//                           merged into the Yjs doc; projection)
// DELETE /api/v1/notes/:id  move to Trash (soft delete, version bump)
import * as notes from "@/lib/notes-service";
import { fail, isNoteId, readJson, resultResponse, withUser } from "@/lib/api/v1";
import { validateNoteContentLength } from "@/utils/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUser(req, "notes:get", async (db) => {
    const r = await notes.getNoteById(async () => db, id);
    return r.success ? resultResponse(r) : fail(404, "not_found");
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUser(req, "notes:save", async (db) => {
    const b = await readJson(req);
    if (!b || typeof b.content !== "string") return fail(400, "Invalid content: Content must be a string");
    const len = validateNoteContentLength(b.content);
    if (!len.valid) return fail(400, len.error || "Content too long");
    const opts: NonNullable<Parameters<typeof notes.updateNote>[5]> = {};
    if (typeof b.baseVersion === "number") opts.baseVersion = b.baseVersion;
    if (b.projection === true) opts.projection = true;
    if (b.conflictCopy !== undefined) opts.conflictCopy = b.conflictCopy as never;
    if (typeof b.queuedAt === "number") opts.queuedAt = b.queuedAt;
    if (typeof b.collabState === "string") opts.collabState = b.collabState;
    const result = await notes.updateNote(
      async () => db,
      id,
      b.content,
      typeof b.goal === "number" ? b.goal : 0,
      typeof b.goalType === "string" ? b.goalType : "",
      opts,
    );
    return resultResponse(result);
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUser(req, "notes:delete", async (db) => {
    const r = await notes.deleteNote(async () => db, id);
    // Already gone counts as deleted (a retried delete).
    if (!r.success && r.error === "not_found") return resultResponse({ success: true });
    return resultResponse(r);
  });
}
