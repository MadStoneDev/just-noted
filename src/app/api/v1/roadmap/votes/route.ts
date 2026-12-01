// GET /api/v1/roadmap/votes  the caller's voted item ids: { success, itemIds }.
// The items themselves the app reads directly under RLS (published only);
// roadmap_votes is service-role only, hence this endpoint.
import { createServiceRoleClient } from "@/utils/supabase/server";
import { votedItemIds } from "@/lib/roadmap-service";
import { fail, json, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUser(req, "roadmap:votes", async (db) => {
    try {
      return json({ success: true, itemIds: await votedItemIds(createServiceRoleClient(), { userId: db.userId }) });
    } catch {
      return fail(500, "Couldn't load votes");
    }
  });
}
