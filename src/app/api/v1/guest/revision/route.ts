// GET /api/v1/guest/revision  the guest's notes revision counter (one GET), for
// the foreground poll: the app refetches the notes only when it changed.
import { getNotesRevision } from "@/utils/redis/note-store";
import { json, withGuest } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withGuest(req, "revision", async (guestId) => {
    try {
      return json({ success: true, revision: await getNotesRevision(guestId) });
    } catch {
      return json({ success: false, error: "unavailable" }, 503);
    }
  });
}
