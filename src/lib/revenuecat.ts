// RevenueCat → the user's app_store / play_store subscription_sources rows
// (docs/mobile/PLAN.md §5 "Server-side receipt checks").
//
// RevenueCat validates the receipts with Apple and Google; we never parse a
// receipt. Webhook events are only a nudge: for every user an event names we
// fetch the subscriber from RevenueCat's REST API and write what it says now.
// So handling is order-independent and idempotent: a late or repeated event
// just re-reads the truth.
//
// The RevenueCat app_user_id is the Supabase user id (the app calls
// Purchases.logIn(userId)); anonymous RevenueCat ids are ignored, so a
// purchase made before signing in can never land on an account.

import { timingSafeEqual } from "node:crypto";
import { writeSource, type Resolution, type SourceName, type SourceRow } from "@/lib/subscription-sources";

type Env = Record<string, string | undefined>;
type Svc = { from: (table: string) => any };

export const RC_API = "https://api.revenuecat.com/v1";

/** The part of RevenueCat's GET /v1/subscribers/{id} answer we read. */
export interface RcSubscription {
  store?: string;
  expires_date?: string | null;
  grace_period_expires_date?: string | null;
  purchase_date?: string | null;
  original_purchase_date?: string | null;
  period_type?: string | null; // normal | trial | intro
  unsubscribe_detected_at?: string | null;
  billing_issues_detected_at?: string | null;
  refunded_at?: string | null;
  is_sandbox?: boolean;
  store_transaction_id?: string | null;
}
export interface RcSubscriber {
  subscriptions?: Record<string, RcSubscription>;
  entitlements?: Record<string, { product_identifier?: string; expires_date?: string | null }>;
  original_app_user_id?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A JustNoted account id (RevenueCat's anonymous ids start with $RCAnonymousID). */
export const isAccountId = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
const later = (a?: string | null, b?: string | null) => (!a ? b ?? null : !b ? a : ms(a) >= ms(b) ? a : b);

/**
 * Whether Scribe is sold here: the "scribe" entitlement's product, or a product
 * id starting justnoted_scribe (Play: justnoted_scribe:monthly / :yearly; App
 * Store: justnoted_scribe_monthly / _yearly). Bare scribe* ids are accepted too.
 */
function isScribeProduct(productId: string, sub: RcSubscriber, entitlement: string): boolean {
  if (sub.entitlements?.[entitlement]?.product_identifier === productId) return true;
  return /^(justnoted_)?scribe([_:.]|$)/i.test(productId);
}

/** "month" / "year" from a product id (justnoted_scribe_monthly, justnoted_scribe:yearly …), else null. */
export function intervalOf(productId: string | null | undefined): "month" | "year" | null {
  if (!productId) return null;
  if (/year|annual|12m/i.test(productId)) return "year";
  if (/month|1m/i.test(productId)) return "month";
  return null;
}

/**
 * The store source rows a RevenueCat subscriber stands for: for each store,
 * its latest Scribe subscription, or a lapsed row when it has none (so a
 * subscription RevenueCat no longer lists, e.g. a refund or a transfer, stops
 * giving Scribe). Sandbox purchases count only when allowSandbox is on.
 */
export function storeRowsFromSubscriber(
  userId: string,
  sub: RcSubscriber,
  opts: { now?: number; allowSandbox?: boolean; entitlement?: string } = {},
): Record<"app_store" | "play_store", Omit<SourceRow, "updated_at"> | null> {
  const now = opts.now ?? Date.now();
  const ent = opts.entitlement ?? "scribe";
  const out: Record<"app_store" | "play_store", Omit<SourceRow, "updated_at"> | null> = { app_store: null, play_store: null };

  for (const store of ["app_store", "play_store"] as const) {
    const candidates = Object.entries(sub.subscriptions ?? {}).filter(
      ([pid, s]) => s.store === store && isScribeProduct(pid, sub, ent) && (opts.allowSandbox || !s.is_sandbox),
    );
    if (!candidates.length) continue;
    // The one that runs latest (grace included).
    const end = (s: RcSubscription) => ms(later(s.expires_date, s.grace_period_expires_date));
    candidates.sort(([, a], [, b]) => (end(b) || 0) - (end(a) || 0));
    const [productId, s] = candidates[0];
    const periodEnd = later(s.expires_date, s.grace_period_expires_date);
    const running = !periodEnd || ms(periodEnd) > now;
    const status = s.refunded_at
      ? "refunded"
      : !running
        ? "expired"
        : s.billing_issues_detected_at && !s.unsubscribe_detected_at
          ? "billing_issue"
          : s.period_type === "trial"
            ? "trialing"
            : "active";
    out[store] = {
      user_id: userId,
      source: store,
      tier: status === "expired" || status === "refunded" ? "draft" : "scribe",
      status,
      period_end: periodEnd,
      will_renew: !s.unsubscribe_detected_at && !s.refunded_at,
      external_customer_id: userId,
      external_subscription_id: s.store_transaction_id ?? null,
      product_id: productId,
      comp_until: null,
    };
  }
  return out;
}

export type FetchSubscriber = (appUserId: string) => Promise<RcSubscriber>;

/** RevenueCat's REST API (secret key: REVENUECAT_SECRET_API_KEY). */
export function revenueCatFetcher(env: Env = process.env, fetchImpl: typeof fetch = fetch): FetchSubscriber | null {
  const key = env.REVENUECAT_SECRET_API_KEY;
  if (!key) return null;
  return async (appUserId) => {
    const r = await fetchImpl(`${RC_API}/subscribers/${encodeURIComponent(appUserId)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`RevenueCat subscriber ${r.status}`);
    const body = (await r.json()) as { subscriber?: RcSubscriber };
    return body.subscriber ?? {};
  };
}

export const allowSandbox = (env: Env = process.env) => env.REVENUECAT_ALLOW_SANDBOX === "1";

/**
 * Re-read one user from RevenueCat and write their store rows. A store with
 * no subscription in RevenueCat is only written when we have a row for it
 * (then it lapses); `prefer` makes a just-bought store the owner.
 */
export async function syncStoreSources(
  svc: Svc,
  userId: string,
  fetchSubscriber: FetchSubscriber,
  opts: { now?: Date; env?: Env; preferPurchase?: boolean } = {},
): Promise<Resolution | null> {
  if (!isAccountId(userId)) return null;
  const now = opts.now ?? new Date();
  const subscriber = await fetchSubscriber(userId);
  const rows = storeRowsFromSubscriber(userId, subscriber, { now: now.getTime(), allowSandbox: allowSandbox(opts.env) });

  const { data: existing } = await svc.from("subscription_sources").select("source").eq("user_id", userId);
  const have = new Set(((existing as { source: string }[] | null) ?? []).map((r) => r.source));

  let res: Resolution | null = null;
  for (const store of ["app_store", "play_store"] as const) {
    const row = rows[store];
    const prefer: SourceName | undefined = opts.preferPurchase && row?.tier === "scribe" ? store : undefined;
    if (row) res = await writeSource(svc, row, { now, prefer });
    else if (have.has(store)) {
      res = await writeSource(svc, { user_id: userId, source: store, tier: "draft", status: "expired", will_renew: false }, { now });
    }
  }
  return res;
}

/** The webhook's Authorization header against REVENUECAT_WEBHOOK_SECRET (raw or "Bearer <secret>"). */
export function webhookAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const given = header.replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface RcEvent {
  id?: string;
  type?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  transferred_from?: string[];
  transferred_to?: string[];
  environment?: string;
}

/** Every JustNoted account an event concerns (a TRANSFER names two sides). */
export function accountsInEvent(e: RcEvent): string[] {
  const all = [e.app_user_id, e.original_app_user_id, ...(e.aliases ?? []), ...(e.transferred_from ?? []), ...(e.transferred_to ?? [])];
  return [...new Set(all.filter(isAccountId))];
}

export type RcWebhookOutcome = { status: number; synced: string[]; skipped: string[]; outcome: "test" | "synced" | "no_accounts" | "unauthorized" | "not_configured" | "bad_request" };

/**
 * POST /api/webhooks/revenuecat: check the secret, then re-sync every account
 * the event names from RevenueCat's API. A database error answers 500 so
 * RevenueCat retries; an account that doesn't exist here is skipped.
 */
export async function handleRevenueCatWebhook(
  authHeader: string | null,
  body: unknown,
  deps: { svc: Svc; fetchSubscriber: FetchSubscriber | null; env?: Env; now?: Date },
): Promise<RcWebhookOutcome> {
  const env = deps.env ?? process.env;
  const none = { synced: [], skipped: [] };
  if (!env.REVENUECAT_WEBHOOK_SECRET || !deps.fetchSubscriber) return { status: 500, outcome: "not_configured", ...none };
  if (!webhookAuthorized(authHeader, env.REVENUECAT_WEBHOOK_SECRET)) return { status: 401, outcome: "unauthorized", ...none };
  const event = (body as { event?: RcEvent } | null)?.event;
  if (!event || typeof event !== "object") return { status: 400, outcome: "bad_request", ...none };
  if (event.type === "TEST") return { status: 200, outcome: "test", ...none };

  const ids = accountsInEvent(event);
  if (!ids.length) return { status: 200, outcome: "no_accounts", ...none };
  const synced: string[] = [];
  const skipped: string[] = [];
  for (const id of ids) {
    try {
      await syncStoreSources(deps.svc, id, deps.fetchSubscriber, { now: deps.now, env });
      synced.push(id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // An id with no JustNoted account (foreign key): nothing to update.
      if (/foreign key|23503|not present in table/i.test(msg)) {
        skipped.push(id);
        continue;
      }
      console.error(`[revenuecat] event ${event.id ?? "?"} (${event.type}) for ${id}: ${msg}`);
      return { status: 500, outcome: "synced", synced, skipped };
    }
  }
  console.log(`[revenuecat] event ${event.id ?? "?"} ${event.type ?? "?"} (${event.environment ?? "?"}): synced ${synced.join(", ") || "none"}`);
  return { status: 200, outcome: "synced", synced, skipped };
}
