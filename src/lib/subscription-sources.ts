// One Scribe plan from several places it can be bought or granted
// (docs/mobile/PLAN.md §5 "Schema change"). Each source (Stripe on the web,
// the App Store, Google Play, a manual comp) records its own state in
// subscription_sources, and only ever writes its own row. The one
// `subscriptions` row every gate reads (resolvePlanTier, getUserTier,
// ownerCanCollaborate) is computed from those rows here, so:
//
//   - "paid is paid": Scribe from any active source unlocks it everywhere;
//   - no source ever downgrades another: the resolved row drops to Draft only
//     when no source is active;
//   - when the owning source lapses while another is active, ownership moves
//     to the other one and the account stays Scribe.

import { resolvePlanTier } from "@/lib/subscription";

export type SourceName = "stripe" | "manual" | "app_store" | "play_store";
export const SOURCES: SourceName[] = ["stripe", "manual", "app_store", "play_store"];
export const STORE_SOURCES: SourceName[] = ["app_store", "play_store"];

export interface SourceRow {
  user_id: string;
  source: SourceName;
  tier: string; // 'draft' | 'scribe'
  /**
   * The source's own status. stripe: Stripe's (active, trialing, past_due,
   * canceled…). manual: active | revoked. Stores: active | trialing |
   * billing_issue (in the store's grace period: still Scribe) | expired | refunded.
   */
  status: string;
  period_end?: string | null;
  will_renew?: boolean | null;
  external_customer_id?: string | null;
  external_subscription_id?: string | null;
  product_id?: string | null;
  comp_until?: string | null;
  updated_at?: string | null;
}

/** The subscriptions row's billing columns, as recompute writes them. */
export interface ResolvedRow {
  tier: "draft" | "scribe";
  status: string;
  plan_source: SourceName;
  comp_until: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_price_id: string | null;
}

export interface CurrentRow {
  tier?: string | null;
  status?: string | null;
  plan_source?: string | null;
  comp_until?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  stripe_price_id?: string | null;
}

const STORE_ACTIVE = new Set(["active", "trialing", "billing_issue"]);

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);

/** Whether this source gives Scribe right now. */
export function sourceIsActive(row: SourceRow, now: number = Date.now()): boolean {
  if (row.tier !== "scribe") return false;
  switch (row.source) {
    case "manual":
      return row.status !== "revoked" && !(row.comp_until && ms(row.comp_until) <= now);
    case "stripe":
      return row.status === "active" || row.status === "trialing";
    case "app_store":
    case "play_store":
      // The store's paid-through date (grace included) bounds it at read
      // time too, in case an expiry event is late.
      return STORE_ACTIVE.has(row.status) && !(row.period_end && ms(row.period_end) <= now);
    default:
      return false;
  }
}

/**
 * The subscription_sources row an existing subscriptions row stands for (the
 * migration's backfill, and the safety net for a user who has a resolved row
 * but no source rows yet).
 */
export function sourceFromLegacyRow(userId: string, row: CurrentRow): SourceRow {
  const source = (SOURCES as string[]).includes(row.plan_source ?? "") ? (row.plan_source as SourceName) : "stripe";
  const manual = source === "manual";
  return {
    user_id: userId,
    source,
    tier: row.tier === "scribe" ? "scribe" : "draft",
    status: manual ? (row.tier === "scribe" ? "active" : "revoked") : row.status || "canceled",
    period_end: manual ? null : row.current_period_end ?? null,
    will_renew: manual ? null : !row.cancel_at_period_end,
    external_customer_id: source === "stripe" ? row.stripe_customer_id ?? null : null,
    external_subscription_id: source === "stripe" ? row.stripe_subscription_id ?? null : null,
    product_id: source === "stripe" ? row.stripe_price_id ?? null : null,
    comp_until: manual ? row.comp_until ?? null : null,
  };
}

function latestEnd(rows: SourceRow[]): SourceRow {
  // No end date (a permanent grant) counts as the latest.
  const end = (r: SourceRow) => (r.period_end ? ms(r.period_end) : Infinity);
  return [...rows].sort((a, b) => end(b) - end(a))[0];
}

export interface Resolution {
  row: ResolvedRow;
  /** The sources giving Scribe now. */
  active: SourceName[];
  /** More than one paying source active at once (someone is billed twice). */
  doubleBilled: boolean;
}

/**
 * The resolved subscriptions row (PLAN.md §5, steps 1–4). `prefer` is a source
 * that was just bought (a Stripe checkout, a store purchase): it becomes the
 * owner if it's active, so "Manage" points at what the person just paid for.
 */
export function resolveSubscription(
  sources: SourceRow[],
  current: CurrentRow | null,
  opts: { now?: number; prefer?: SourceName } = {},
): Resolution {
  const now = opts.now ?? Date.now();
  const by = new Map(sources.map((r) => [r.source, r]));
  const active = sources.filter((r) => sourceIsActive(r, now));
  const activeNames = active.map((r) => r.source);
  const currentOwner = (current?.plan_source ?? null) as SourceName | null;

  let owner: SourceName;
  if (opts.prefer && activeNames.includes(opts.prefer)) owner = opts.prefer;
  else if (currentOwner && activeNames.includes(currentOwner)) owner = currentOwner;
  else if (active.length) owner = activeNames.includes("manual") ? "manual" : latestEnd(active).source;
  else if (currentOwner && currentOwner !== "manual" && (SOURCES as string[]).includes(currentOwner)) owner = currentOwner;
  else {
    // Nothing active and the owner was a manual grant (or nothing): hand it
    // to the last real billing source, else Stripe, so a later purchase takes
    // over cleanly and "Manage billing" points somewhere sensible.
    const billing = sources.filter((r) => r.source !== "manual");
    owner = billing.length ? [...billing].sort((a, b) => ms(b.updated_at) - ms(a.updated_at) || 0)[0].source : "stripe";
  }

  const o = by.get(owner);
  const stripe = by.get("stripe");
  const isScribe = active.length > 0;
  const status = o
    ? owner === "manual"
      ? isScribe ? "active" : "cancelled"
      : o.status
    : "cancelled";

  const paying = activeNames.filter((s) => s !== "manual");
  return {
    active: activeNames,
    doubleBilled: paying.length > 1,
    row: {
      // Nothing active: the owner's own tier is kept (a past-due Stripe
      // subscription stays tier 'scribe' with status past_due, as the Stripe
      // webhook always wrote it); resolvePlanTier reads it as Draft.
      tier: isScribe || (owner !== "manual" && o?.tier === "scribe") ? "scribe" : "draft",
      // Scribe from a store in its billing-grace period still reads as
      // active to resolvePlanTier.
      status: isScribe && !["active", "trialing"].includes(status) ? "active" : status,
      plan_source: owner,
      comp_until: owner === "manual" ? o?.comp_until ?? null : null,
      current_period_end: owner === "manual" ? null : o?.period_end ?? current?.current_period_end ?? null,
      cancel_at_period_end: owner !== "manual" && o?.will_renew === false,
      stripe_customer_id: stripe?.external_customer_id ?? current?.stripe_customer_id ?? null,
      stripe_subscription_id: owner === "stripe" ? stripe?.external_subscription_id ?? null : null,
      stripe_price_id: stripe?.product_id ?? (owner === "stripe" ? current?.stripe_price_id ?? null : null),
    },
  };
}

type Svc = { from: (table: string) => any };

const RESOLVED_COLS =
  "tier, status, plan_source, comp_until, current_period_end, cancel_at_period_end, stripe_customer_id, stripe_subscription_id, stripe_price_id";

async function readSources(svc: Svc, userId: string): Promise<SourceRow[]> {
  const { data, error } = await svc.from("subscription_sources").select("*").eq("user_id", userId);
  if (error) throw new Error(error.message ?? String(error));
  return (data as SourceRow[] | null) ?? [];
}

async function readCurrent(svc: Svc, userId: string): Promise<CurrentRow | null> {
  const { data } = await svc.from("subscriptions").select(RESOLVED_COLS).eq("user_id", userId).maybeSingle();
  return (data as CurrentRow | null) ?? null;
}

/**
 * Make sure a user with a resolved row has its source row before anything
 * writes another source (else the first new source row would hide, e.g., a
 * manual grant that predates this table). The migration backfills everyone;
 * this covers rows written by an older server during a deploy.
 */
async function ensureBackfilled(svc: Svc, userId: string, sources: SourceRow[], current: CurrentRow | null): Promise<SourceRow[]> {
  if (sources.length || !current) return sources;
  const legacy = sourceFromLegacyRow(userId, current);
  const { error } = await svc
    .from("subscription_sources")
    .upsert({ ...legacy, updated_at: new Date().toISOString() }, { onConflict: "user_id,source" });
  if (error) throw new Error(error.message ?? String(error));
  return [legacy];
}

/**
 * Write one source's row (merged over what's there), then recompute. Each
 * caller (Stripe webhook, RevenueCat sync, admin comp) only ever passes its
 * own source.
 */
export async function writeSource(
  svc: Svc,
  row: Partial<SourceRow> & { user_id: string; source: SourceName },
  opts: { now?: Date; prefer?: SourceName } = {},
): Promise<Resolution> {
  const now = opts.now ?? new Date();
  const current = await readCurrent(svc, row.user_id);
  let sources = await ensureBackfilled(svc, row.user_id, await readSources(svc, row.user_id), current);
  const existing = sources.find((s) => s.source === row.source);
  const next: SourceRow = { tier: "draft", status: "canceled", ...existing, ...row, updated_at: now.toISOString() };
  const { error } = await svc.from("subscription_sources").upsert(next, { onConflict: "user_id,source" });
  if (error) throw new Error(error.message ?? String(error));
  sources = [...sources.filter((s) => s.source !== row.source), next];
  return applyResolution(svc, row.user_id, sources, current, { now: now.getTime(), prefer: opts.prefer });
}

/** Recompute the resolved row from the source rows as they are. */
export async function recomputeSubscription(svc: Svc, userId: string, opts: { now?: Date; prefer?: SourceName } = {}): Promise<Resolution> {
  const current = await readCurrent(svc, userId);
  const sources = await ensureBackfilled(svc, userId, await readSources(svc, userId), current);
  return applyResolution(svc, userId, sources, current, { now: (opts.now ?? new Date()).getTime(), prefer: opts.prefer });
}

const same = (k: string, a: unknown, b: unknown) =>
  k === "cancel_at_period_end" ? !!a === !!b : (a ?? null) === (b ?? null);

async function applyResolution(
  svc: Svc,
  userId: string,
  sources: SourceRow[],
  current: CurrentRow | null,
  opts: { now: number; prefer?: SourceName },
): Promise<Resolution> {
  const res = resolveSubscription(sources, current, opts);
  if (res.doubleBilled || (res.active.includes("manual") && res.active.length > 1)) {
    // Someone is being billed while another source already gives them Scribe.
    // A store subscription can't be cancelled by us: tell them to cancel one.
    console.error(`[billing] ALERT user ${userId} has Scribe from more than one source: ${res.active.join(", ")}`);
  }
  if (!current && sources.length === 0) return res; // nothing to write

  // Only the columns that change (an unchanged row isn't rewritten).
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(res.row)) {
    if (!current || !same(k, (current as Record<string, unknown>)[k], v)) patch[k] = v;
  }
  if (Object.keys(patch).length === 0) return res;
  patch.updated_at = new Date(opts.now).toISOString();

  if (current) {
    const { error } = await svc.from("subscriptions").update(patch).eq("user_id", userId);
    if (error) throw new Error(error.message ?? String(error));
  } else {
    const { error } = await svc.from("subscriptions").upsert({ user_id: userId, ...patch }, { onConflict: "user_id" });
    if (error) throw new Error(error.message ?? String(error));
  }
  // Sanity: the gates read this row through resolvePlanTier.
  if ((resolvePlanTier({ ...current, ...patch } as never, opts.now) === "scribe") !== res.active.length > 0) {
    console.error(`[billing] resolved row for ${userId} doesn't read back as ${res.active.length ? "Scribe" : "Draft"}`);
  }
  return res;
}
