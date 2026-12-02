// GET  /api/v1/notes/:id/chat  the note's chat: {success, available, canSend,
//      messages, unread}. available: I take part (owner or shared with me)
//      and the note is shared with someone (the web's noteChatAvailable);
//      canSend: the owner's plan includes collaboration (read-only otherwise).
//      ?unread=1 answers only {success, available, unread} (the badge).
// POST /api/v1/notes/:id/chat  send: text {body, anchor?}, or an uploaded
//      attachment {key, kind, mime, size?, body?} after POST …/chat/media.
// The web's own chatActions run as the caller, so the same rules, limits and
// notifications.
import {
  getChatUnread,
  listChatMessages,
  noteChatAvailable,
  sendChatMediaMessage,
  sendChatMessage,
} from "@/app/actions/chatActions";
import { chatStatus, fail, isNoteId, json, readJson, withUserScope } from "@/lib/api/v1";
import { parseChatSend } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  const unreadOnly = new URL(req.url).searchParams.get("unread") === "1";
  return withUserScope(req, "chat:list", async () => {
    const available = await noteChatAvailable(id);
    if (!available) return json({ success: true, available: false, canSend: false, messages: [], unread: 0 });
    const unread = await getChatUnread(id);
    if (unreadOnly) return json({ success: true, available: true, unread });
    const r = await listChatMessages(id);
    if (!r.success) return fail(403, "You don't have access to this chat");
    return json({ success: true, available: true, canSend: r.canSend, messages: r.messages, unread });
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUserScope(req, "chat:send", async () => {
    const parsed = parseChatSend(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const v = parsed.value;
    const r =
      v.type === "text"
        ? await sendChatMessage(id, v.body, v.anchor)
        : await sendChatMediaMessage(id, { key: v.key, kind: v.kind, mime: v.mime, meta: v.size ? { size: v.size } : undefined, body: v.body });
    return json(r, chatStatus(r));
  });
}
