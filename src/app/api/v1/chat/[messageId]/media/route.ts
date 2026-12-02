// GET /api/v1/chat/:messageId/media  a short-lived URL for a message's
//     attachment {success, url, expiresInSeconds}, for the note's participants
//     only (the web's getChatMediaUrl).
import { getChatMediaUrl } from "@/app/actions/chatActions";
import { fail, isNoteId, json, withUserScope } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ messageId: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { messageId } = await params;
  if (!isNoteId(messageId)) return fail(400, "Invalid message id");
  return withUserScope(req, "chat:media-url", async () => {
    const r = await getChatMediaUrl(messageId);
    if (!r.ok) return fail(404, "Not found");
    return json({ success: true, url: r.url, expiresInSeconds: r.expiresInSeconds });
  });
}
