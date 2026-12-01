// PATCH /api/v1/notes/:id/fields  {title?, isPinned?, isPrivate?, isCollapsed?, order?, notebookId?}
// Each field goes through the same function its server action uses
// (notebookId: uuid moves the note into that notebook, null makes it loose;
// as the web's assignNoteToNotebook, a notebook that isn't the caller's is a 404).
import * as notes from "@/lib/notes-service";
import { assignNoteToNotebook } from "@/lib/notebooks-service";
import { fail, isNoteId, readJson, resultResponse, withUser } from "@/lib/api/v1";
import { validateNoteTitleLength } from "@/utils/validation";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUser(req, "notes:fields", async (db) => {
    const b = await readJson(req);
    if (!b) return fail(400, "Invalid data");
    const auth = async () => db;
    const steps: Array<() => Promise<{ success: boolean; error?: string }>> = [];
    if (b.title !== undefined) {
      if (typeof b.title !== "string") return fail(400, "Invalid title");
      const len = validateNoteTitleLength(b.title);
      if (!len.valid) return fail(400, len.error || "Title too long");
      steps.push(() => notes.updateNoteTitle(auth, id, b.title as string));
    }
    if (b.isPinned !== undefined) {
      if (typeof b.isPinned !== "boolean") return fail(400, "Invalid isPinned");
      steps.push(() => notes.updateNotePinStatus(auth, id, b.isPinned as boolean));
    }
    if (b.isPrivate !== undefined) {
      if (typeof b.isPrivate !== "boolean") return fail(400, "Invalid isPrivate");
      steps.push(() => notes.updateNotePrivacyStatus(auth, id, b.isPrivate as boolean));
    }
    if (b.isCollapsed !== undefined) {
      if (typeof b.isCollapsed !== "boolean") return fail(400, "Invalid isCollapsed");
      steps.push(() => notes.updateNoteCollapsedStatus(auth, id, b.isCollapsed as boolean));
    }
    if (b.order !== undefined) {
      if (typeof b.order !== "number" || b.order < 0) return fail(400, "Invalid order");
      steps.push(() => notes.updateSupabaseNoteOrder(auth, id, b.order as number));
    }
    if (b.notebookId !== undefined) {
      if (b.notebookId !== null && !isNoteId(b.notebookId)) return fail(400, "Invalid notebookId");
      steps.push(() => assignNoteToNotebook(auth, id, b.notebookId as string | null));
    }
    if (steps.length === 0) return fail(400, "Invalid data: no fields");
    for (const step of steps) {
      const r = await step();
      if (!r.success) return resultResponse(r);
    }
    return resultResponse({ success: true });
  });
}
