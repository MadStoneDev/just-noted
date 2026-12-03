// What the app's plan and purchase screens show (docs/mobile/PLAN.md §5
// "Double billing", "What each kind of subscriber sees"). Pure: the routes
// read the rows and pass them in.
//
// The paywall guard: the app asks GET /api/v1/billing/status before it shows
// any buy button. Anyone with Scribe from any source (the web, the other
// store, a comp) gets canPurchase=false, so no one is billed twice. The web's
// checkout refuses anyone with Scribe the same way (stripe-checkout.ts).

import { resolvePlanTier } from "@/lib/subscription";
import type { SourceName, SourceRow } from "@/lib/subscription-sources";
import { intervalOf } from "@/lib/revenuecat";

type Env = Record<string, string | undefined>;
export type Platform = "ios" | "android";

/** The server switch for in-app purchase, per platform: IAP_IOS=1, IAP_ANDROID=1. */
export function iapConfig(env: Env = process.env): Record<Platform, boolean> {
  return { ios: env.IAP_IOS === "1", android: env.IAP_ANDROID === "1" };
}

export const platformOf = (v: unknown): Platform | null => (v === "ios" || v === "android" ? v : null);

export type PurchaseBlock =
  | "already_scribe" // Scribe from any source
  | "billing_issue" // an existing subscription has a payment problem: fix that, don't buy another
  | "iap_off" // in-app purchase is switched off for this platform
  | "unknown_platform";

export interface BillingStatus {
  tier: "draft" | "scribe";
  /** Who bills (or comps) the plan: stripe | manual | app_store | play_store. */
  owner: SourceName;
  canPurchase: boolean;
  block: PurchaseBlock | null;
  iap: boolean;
  plan: {
    interval: "month" | "year" | null;
    productId: string | null;
    /** Renews on / ends on (ISO), for a paid plan. */
    periodEnd: string | null;
    /** false = cancelled: Scribe until periodEnd, then Draft. */
    willRenew: boolean | null;
    /** Manual comps: when it ends (null = no end). */
    compUntil: string | null;
    /** The owner store reported a failed renewal (grace period). */
    billingIssue: boolean;
  };
  /** Scribe from more than one paying source at once. */
  doubleBilled: boolean;
}

export interface ResolvedInput {
  tier?: string | null;
  status?: string | null;
  plan_source?: string | null;
  comp_until?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean | null;
  stripe_subscription_id?: string | null;
  stripe_price_id?: string | null;
}

const STRIPE_PROBLEM = new Set(["past_due", "unpaid", "incomplete"]);

export function billingStatusFor(input: {
  row: ResolvedInput | null;
  sources: SourceRow[];
  platform: Platform | null;
  iap: Record<Platform, boolean>;
  now?: number;
}): BillingStatus {
  const now = input.now ?? Date.now();
  const row = input.row;
  const tier = resolvePlanTier(row, now);
  const owner = ((row?.plan_source as SourceName) || "stripe") as SourceName;
  const ownerRow = input.sources.find((s) => s.source === owner);
  const iap = input.platform ? input.iap[input.platform] : false;

  const stripeProblem =
    (owner === "stripe" && !!row?.stripe_subscription_id && STRIPE_PROBLEM.has(row?.status ?? "")) ||
    input.sources.some((s) => s.source === "stripe" && STRIPE_PROBLEM.has(s.status));

  let block: PurchaseBlock | null = null;
  if (!input.platform) block = "unknown_platform";
  else if (tier === "scribe") block = "already_scribe";
  else if (stripeProblem) block = "billing_issue";
  else if (!iap) block = "iap_off";

  const productId = owner === "stripe" ? row?.stripe_price_id ?? null : ownerRow?.product_id ?? null;
  const paid = owner !== "manual";
  const activePaying = input.sources.filter(
    (s) => s.source !== "manual" && s.tier === "scribe" && (s.source === "stripe" ? ["active", "trialing"].includes(s.status) : ["active", "trialing", "billing_issue"].includes(s.status) && !(s.period_end && new Date(s.period_end).getTime() <= now)),
  );

  return {
    tier,
    owner,
    canPurchase: block === null,
    block,
    iap,
    plan: {
      interval: owner === "app_store" || owner === "play_store" ? intervalOf(productId) : null,
      productId: owner === "app_store" || owner === "play_store" ? productId : null,
      periodEnd: paid ? row?.current_period_end ?? ownerRow?.period_end ?? null : null,
      willRenew: paid && tier === "scribe" ? !row?.cancel_at_period_end : null,
      compUntil: owner === "manual" ? row?.comp_until ?? null : null,
      billingIssue: ownerRow?.status === "billing_issue" || (owner === "stripe" && stripeProblem),
    },
    doubleBilled: activePaying.length > 1,
  };
}
