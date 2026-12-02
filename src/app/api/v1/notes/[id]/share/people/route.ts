// DELETE /api/v1/notes/:id/share/people?username=<handle>  remove one person's
//        access (the web's sharingOperation "removeUser": the note leaves live
//        collaboration when its last editor goes).
import { sharingOperation } from "@/app/actions/sharing";
import { fail, isNoteId, json, shareStatus, withUserScope } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  const username = new URL(req.url).searchParams.get("username")?.trim() ?? "";
  if (!username || username.length > 100) return fail(400, "Invalid username");
  return withUserScope(req, "share:remove", async (db) => {
    const r = (await sharingOperation({ operation: "removeUser", noteId: id, username, currentUserId: db.userId })) as {
      success: boolean;
      error?: string;
    };
    return json(r, shareStatus(r));
  });
}
