// GET /api/v1/billing/status?platform=ios|android  the caller's plan as the
// app's plan and purchase screens show it, and whether this account may buy
// Scribe here (the paywall guard, lib/billing-status.ts): {success, tier,
// owner, canPurchase, block, iap, plan: {interval, productId, periodEnd,
// willRenew, compUntil, billingIssue}, doubleBilled}.
import { fail, json, withUser } from "@/lib/api/v1";
import { getBillingStatus } from "@/lib/billing-service";
import { platformOf } from "@/lib/billing-status";
import { createServiceRoleClient } from "@/utils/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUser(req, "billing:status", async (db) => {
    const platform = platformOf(new URL(req.url).searchParams.get("platform"));
    try {
      return json({ success: true, ...(await getBillingStatus(createServiceRoleClient(), db.userId, platform)) });
    } catch (e) {
      console.error("[billing] status:", e);
      return fail(500, "Failed to load billing status");
    }
  });
}
