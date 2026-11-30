// PATCH /api/v1/guest/notes/:id/fields  {title?, isPinned?, isPrivate?, isCollapsed?, order?}
import { guestNoteOperation } from "@/lib/guest-notes";
import { fail, isNoteId, readJson, resultResponse, withGuest } from "@/lib/api/v1";
import { validateNoteTitleLength } from "@/utils/validation";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: noteId } = await params;
  if (!isNoteId(noteId)) return fail(400, "Invalid note id");
  return withGuest(req, "notes:fields", async (userId) => {
    const b = await readJson(req);
    if (!b) return fail(400, "Invalid data");
    const ops: Parameters<typeof guestNoteOperation>[0][] = [];
    if (b.title !== undefined) {
      if (typeof b.title !== "string" || !validateNoteTitleLength(b.title).valid) return fail(400, "Invalid title");
      ops.push({ operation: "updateTitle", userId, noteId, title: b.title });
    }
    if (b.isPinned !== undefined) {
      if (typeof b.isPinned !== "boolean") return fail(400, "Invalid isPinned");
      ops.push({ operation: "updatePin", userId, noteId, isPinned: b.isPinned });
    }
    if (b.isPrivate !== undefined) {
      if (typeof b.isPrivate !== "boolean") return fail(400, "Invalid isPrivate");
      ops.push({ operation: "updatePrivacy", userId, noteId, isPrivate: b.isPrivate });
    }
    if (b.isCollapsed !== undefined) {
      if (typeof b.isCollapsed !== "boolean") return fail(400, "Invalid isCollapsed");
      ops.push({ operation: "updateCollapsed", userId, noteId, isCollapsed: b.isCollapsed });
    }
    if (b.order !== undefined) {
      if (typeof b.order !== "number" || b.order < 0) return fail(400, "Invalid order");
      ops.push({ operation: "updateOrder", userId, noteId, order: b.order });
    }
    if (ops.length === 0) return fail(400, "Invalid data: no fields");
    for (const op of ops) {
      const r = await guestNoteOperation(op);
      if (!r.success) return resultResponse(r);
    }
    return resultResponse({ success: true });
  });
}
