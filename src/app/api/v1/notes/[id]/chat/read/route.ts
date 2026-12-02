// POST /api/v1/notes/:id/chat/read  mark the note's chat read up to now (the
//      web's markChatRead: clears the unread badge and the chat notifications).
import { markChatRead } from "@/app/actions/chatActions";
import { fail, isNoteId, json, withUserScope } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUserScope(req, "chat:read", async () => {
    const r = await markChatRead(id);
    return json(r, r.success ? 200 : 500);
  });
}
