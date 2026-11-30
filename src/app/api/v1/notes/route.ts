// GET  /api/v1/notes  the caller's live notes (same query as getNotesByUserId)
// POST /api/v1/notes  create a note {note: Partial<CombinedNote>} (same as createNote)
import * as notes from "@/lib/notes-service";
import { fail, isNoteId, readJson, resultResponse, withUser } from "@/lib/api/v1";
import { validateNoteContentLength, validateNoteTitleLength } from "@/utils/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUser(req, "notes:list", async (db) => resultResponse(await notes.getNotesByUserId(async () => db)));
}

export async function POST(req: Request) {
  return withUser(req, "notes:create", async (db) => {
    const body = await readJson(req);
    const note = body?.note as Record<string, unknown> | undefined;
    if (!note || !isNoteId(note.id)) return fail(400, "Invalid note: a UUID id is required");
    const title = typeof note.title === "string" ? note.title : "";
    const content = typeof note.content === "string" ? note.content : "";
    if (!validateNoteTitleLength(title).valid || !validateNoteContentLength(content).valid) {
      return fail(400, "Invalid note: too long");
    }
    // Only the fields a client may set on create; author, version and
    // timestamps are the server's.
    const now = Date.now();
    const input = {
      id: note.id,
      title,
      content,
      contentFormat: note.contentFormat === "html" ? ("html" as const) : ("markdown" as const),
      isPinned: note.isPinned === true,
      isPrivate: note.isPrivate !== false,
      isCollapsed: note.isCollapsed === true,
      order: typeof note.order === "number" && note.order >= 0 ? Math.floor(note.order) : 0,
      goal: typeof note.goal === "number" ? note.goal : 0,
      goal_type: (note.goal_type === "words" || note.goal_type === "characters" ? note.goal_type : "") as
        | "words"
        | "characters"
        | "",
      notebookId: typeof note.notebookId === "string" && isNoteId(note.notebookId) ? note.notebookId : null,
      createdAt: typeof note.createdAt === "number" ? note.createdAt : now,
      updatedAt: now,
      version: 1,
      source: "supabase" as const,
    };
    const result = await notes.createNote(async () => db, input);
    if (!result.success) {
      // A retried create whose first attempt landed: the note is there already.
      const existing = await notes.getNoteById(async () => db, input.id);
      if (existing.success) return resultResponse({ success: true, note: existing.note } as never);
    }
    return resultResponse(result);
  });
}
