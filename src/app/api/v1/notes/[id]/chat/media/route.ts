// POST /api/v1/notes/:id/chat/media  {kind: "image"|"gif"|"audio", mime, size}:
//      a short-lived upload URL for one attachment {success, url, key} (the
//      web's requestChatMediaUpload: the allowlist, size caps, the owner's plan
//      and the send rate). The app PUTs the file there, then sends {key, …}
//      to POST …/chat.
import { requestChatMediaUpload } from "@/app/actions/chatActions";
import { chatStatus, fail, isNoteId, json, readJson, withUserScope } from "@/lib/api/v1";
import { parseChatMediaRequest } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUserScope(req, "chat:media", async () => {
    const parsed = parseChatMediaRequest(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const r = await requestChatMediaUpload(id, parsed.value.kind, parsed.value.mime, parsed.value.size);
    return json({ success: r.ok, url: r.url, key: r.key, error: r.error }, chatStatus(r));
  });
}
