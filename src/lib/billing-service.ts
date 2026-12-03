// Reads and syncs for the app's billing endpoints (/api/v1/billing/*). Not a
// "use server" file: takes a service-role client (subscription_sources is
// written by the server only).
import { billingStatusFor, iapConfig, type BillingStatus, type Platform } from "@/lib/billing-status";
import { recomputeSubscription, type SourceRow } from "@/lib/subscription-sources";
import { syncStoreSources, type FetchSubscriber } from "@/lib/revenuecat";

type Svc = { from: (table: string) => any };
type Env = Record<string, string | undefined>;

const ROW_COLS = "tier, status, plan_source, comp_until, current_period_end, cancel_at_period_end, stripe_subscription_id, stripe_price_id";

export async function getBillingStatus(svc: Svc, userId: string, platform: Platform | null, env: Env = process.env, now = new Date()): Promise<BillingStatus> {
  const [{ data: row }, { data: sources }] = await Promise.all([
    svc.from("subscriptions").select(ROW_COLS).eq("user_id", userId).maybeSingle(),
    svc.from("subscription_sources").select("*").eq("user_id", userId),
  ]);
  return billingStatusFor({ row: row ?? null, sources: (sources as SourceRow[] | null) ?? [], platform, iap: iapConfig(env), now: now.getTime() });
}

/**
 * After a purchase or restore: re-read the caller from RevenueCat (when it's
 * configured), recompute, and answer with the new status. A store that was
 * just bought becomes the plan's owner.
 */
export async function syncBilling(
  svc: Svc,
  userId: string,
  platform: Platform | null,
  fetchSubscriber: FetchSubscriber | null,
  env: Env = process.env,
  now = new Date(),
): Promise<BillingStatus> {
  if (fetchSubscriber) await syncStoreSources(svc, userId, fetchSubscriber, { now, env, preferPurchase: true });
  else await recomputeSubscription(svc, userId, { now });
  return getBillingStatus(svc, userId, platform, env, now);
}
