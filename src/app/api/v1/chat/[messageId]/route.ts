// PATCH  /api/v1/chat/:messageId  {body}: edit my own message ("(edited)").
// DELETE /api/v1/chat/:messageId  delete my own message ("Message deleted"
//        for everyone; its attachment and edit history are purged).
// The web's editChatMessage / deleteOwnChatMessage, run as the caller.
import { deleteOwnChatMessage, editChatMessage } from "@/app/actions/chatActions";
import { chatStatus, fail, isNoteId, json, readJson, withUserScope } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ messageId: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const { messageId } = await params;
  if (!isNoteId(messageId)) return fail(400, "Invalid message id");
  return withUserScope(req, "chat:edit", async () => {
    const b = await readJson(req);
    if (!b || typeof b.body !== "string") return fail(400, "Message is empty");
    const r = await editChatMessage(messageId, b.body);
    return json(r, chatStatus(r));
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { messageId } = await params;
  if (!isNoteId(messageId)) return fail(400, "Invalid message id");
  return withUserScope(req, "chat:delete", async () => {
    const r = await deleteOwnChatMessage(messageId);
    return json(r, r.success ? 200 : 403);
  });
}
