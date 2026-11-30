// PATCH  /api/v1/guest/notes/:id  save content {content, goal?, goalType?,
//                                 baseVersion?, conflictCopy?, queuedAt?}
//                                 (atomic per-note CAS in Valkey)
// DELETE /api/v1/guest/notes/:id  delete (guest notes have no Trash)
import { guestNoteOperation } from "@/lib/guest-notes";
import { fail, isNoteId, readJson, resultResponse, withGuest } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withGuest(req, "notes:save", async (guestId) => {
    const b = await readJson(req);
    if (!b || typeof b.content !== "string") return fail(400, "Invalid content: Content must be a string");
    return resultResponse(
      await guestNoteOperation({
        operation: "update",
        userId: guestId,
        noteId: id,
        content: b.content,
        goal: typeof b.goal === "number" ? b.goal : 0,
        goalType: typeof b.goalType === "string" ? b.goalType : "",
        baseVersion: typeof b.baseVersion === "number" ? b.baseVersion : undefined,
        conflictCopy: b.conflictCopy as never,
        queuedAt: typeof b.queuedAt === "number" ? b.queuedAt : undefined,
      }),
    );
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withGuest(req, "notes:delete", async (guestId) => {
    const r: { success: boolean; error?: string } = await guestNoteOperation({ operation: "delete", userId: guestId, noteId: id });
    // Already gone counts as deleted (a retried delete).
    if (!r.success && r.error === "Note not found") return resultResponse({ success: true });
    return resultResponse(r);
  });
}
