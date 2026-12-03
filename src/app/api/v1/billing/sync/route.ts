// POST /api/v1/billing/sync {platform}  called by the app right after a
// purchase or a restore: re-reads the caller from RevenueCat and recomputes
// the plan, so Scribe shows at once instead of when the webhook arrives.
// Answers like /billing/status.
import { fail, json, readJson, withUser } from "@/lib/api/v1";
import { syncBilling } from "@/lib/billing-service";
import { platformOf } from "@/lib/billing-status";
import { revenueCatFetcher } from "@/lib/revenuecat";
import { createServiceRoleClient } from "@/utils/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withUser(req, "billing:sync", async (db) => {
    const body = await readJson(req);
    const platform = platformOf(body?.platform);
    const fetcher = revenueCatFetcher();
    if (!fetcher) console.error("[billing] sync: REVENUECAT_SECRET_API_KEY isn't set; recomputing without the stores");
    try {
      return json({ success: true, ...(await syncBilling(createServiceRoleClient(), db.userId, platform, fetcher)) });
    } catch (e) {
      console.error("[billing] sync:", e);
      return fail(502, "Couldn't check your purchase with the store. Try Restore purchases in a moment.");
    }
  });
}
