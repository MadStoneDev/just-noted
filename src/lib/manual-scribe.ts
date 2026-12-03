// Manual (comped/admin) Scribe grants. Kept apart from the "use server" admin
// file so it can be tested against an in-memory Supabase fake.
//
// A grant is the user's subscription_sources(source='manual') row; the
// resolved subscriptions row is recomputed from all sources
// (lib/subscription-sources.ts). The resolved row's stripe_subscription_id is
// cleared while manual owns it, and the Stripe customer id is kept so a later
// real checkout reuses the same customer.
//
// A comp on top of an active App Store / Google Play plan is allowed (we
// can't cancel a store subscription; the store plan stays the owner and the
// comp takes over if it lapses). On top of a live Stripe subscription it's
// refused: cancel that in Stripe first.

import { writeSource } from "@/lib/subscription-sources";

type Svc = { from: (table: string) => any };

export type ManualScribeResult = { success: boolean; error?: string };

const LIVE_STRIPE_STATUSES = ["active", "trialing", "past_due", "unpaid", "incomplete"];

export async function grantManualScribe(
  svc: Svc,
  userId: string,
  compUntil: string | null = null,
  now: Date = new Date(),
): Promise<ManualScribeResult> {
  const { data: existing } = await svc
    .from("subscriptions")
    .select("plan_source, status, stripe_subscription_id")
    .eq("user_id", userId)
    .maybeSingle();
  const row = existing as { plan_source?: string; status?: string; stripe_subscription_id?: string | null } | null;
  // Clearing a live subscription's id would leave the person billed with nothing
  // syncing their plan. Cancel it in Stripe first.
  if (
    row &&
    row.plan_source !== "manual" &&
    row.stripe_subscription_id &&
    LIVE_STRIPE_STATUSES.includes(row.status ?? "")
  ) {
    return {
      success: false,
      error: "This account has a live Stripe subscription. Cancel it in Stripe before granting Scribe manually.",
    };
  }

  try {
    await writeSource(svc, { user_id: userId, source: "manual", tier: "scribe", status: "active", comp_until: compUntil }, { now });
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Couldn't save" };
  }
}

/**
 * Remove a manual grant. Only touches a manual row: a Stripe subscriber's plan
 * follows their subscription and is changed in Stripe, never here.
 */
export async function revokeManualScribe(svc: Svc, userId: string, now: Date = new Date()): Promise<ManualScribeResult> {
  const { data: existing } = await svc
    .from("subscriptions")
    .select("plan_source")
    .eq("user_id", userId)
    .maybeSingle();
  const { data: manual } = await svc
    .from("subscription_sources")
    .select("status")
    .eq("user_id", userId)
    .eq("source", "manual")
    .maybeSingle();
  const source = (existing as { plan_source?: string } | null)?.plan_source;
  if (!existing && !manual) return { success: true }; // no row = already Draft
  if (!manual && source !== "manual") {
    return { success: false, error: "This Scribe plan is billed through Stripe or an app store. Cancel it there instead." };
  }
  try {
    await writeSource(svc, { user_id: userId, source: "manual", tier: "draft", status: "revoked", comp_until: null }, { now });
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Couldn't save" };
  }
}
