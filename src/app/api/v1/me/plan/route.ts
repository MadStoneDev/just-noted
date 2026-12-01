// GET /api/v1/me/plan  the caller's plan, so the app shows the web's limit
// messages up front: {success, tier, limits, retention: {trashDays,
// trashOptions, retentionDays, scribeRetentionPref, graceAnchor}, features,
// notebookCount}. limits/features are PLANS[tier] (lib/plans.ts).
import { getPlanInfo } from "@/lib/plan-service";
import { fail, json, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUser(req, "me:plan", async (db) => {
    try {
      return json({ success: true, ...(await getPlanInfo(db)) });
    } catch (e) {
      console.error("Failed to load plan:", e);
      return fail(500, "Failed to load plan");
    }
  });
}
