// POST /api/v1/roadmap/:id/vote  toggle the caller's vote on a published
// item: { success, voted, count } (the server's answer wins over the app's
// optimistic toggle).
import { createServiceRoleClient } from "@/utils/supabase/server";
import { isPublicRoadmapItem, toggleRoadmapVote } from "@/lib/roadmap-service";
import { clientIp, fail, isNoteId, json, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid item id");
  return withUser(req, "roadmap:vote", async (db) => {
    const svc = createServiceRoleClient();
    try {
      if (!(await isPublicRoadmapItem(svc, id))) return fail(404, "not_found");
      const ip = clientIp(req);
      const r = await toggleRoadmapVote(svc, id, { userId: db.userId }, ip === "unknown" ? null : ip);
      return json({ success: true, ...r });
    } catch {
      return fail(500, "Couldn't record your vote.");
    }
  });
}
