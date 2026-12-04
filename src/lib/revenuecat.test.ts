import { describe, expect, it, vi } from "vitest";
import {
  accountsInEvent,
  handleRevenueCatWebhook,
  intervalOf,
  revenueCatFetcher,
  storeRowsFromSubscriber,
  syncStoreSources,
  webhookAuthorized,
  type RcSubscriber,
} from "@/lib/revenuecat";
import { resolvePlanTier } from "@/lib/subscription";
import { fakeSupabase } from "@/lib/fake-supabase.testutil";

const NOW = new Date("2026-12-04T00:00:00Z");
const U = "3f1c2b9a-1111-4222-8333-444455556666";
const OTHER = "9a8b7c6d-1111-4222-8333-444455556666";
const FUTURE = "2027-01-04T00:00:00Z";
const PAST = "2026-11-01T00:00:00Z";
const ENV = { REVENUECAT_WEBHOOK_SECRET: "whsec_rc", REVENUECAT_ALLOW_SANDBOX: "" };

const monthlyIos = (extra: Record<string, unknown> = {}): RcSubscriber => ({
  subscriptions: { justnoted_scribe_monthly: { store: "app_store", expires_date: FUTURE, period_type: "normal", is_sandbox: false, store_transaction_id: "tx1", ...extra } },
  entitlements: { scribe: { product_identifier: "justnoted_scribe_monthly", expires_date: FUTURE } },
});

describe("storeRowsFromSubscriber", () => {
  const now = NOW.getTime();
  it("an active App Store monthly → Scribe on app_store, nothing on Play", () => {
    const r = storeRowsFromSubscriber(U, monthlyIos(), { now });
    expect(r.app_store).toMatchObject({ source: "app_store", tier: "scribe", status: "active", period_end: FUTURE, will_renew: true, product_id: "justnoted_scribe_monthly" });
    expect(r.play_store).toBeNull();
  });

  it("cancelled (unsubscribe detected): Scribe until the period ends, won't renew", () => {
    const r = storeRowsFromSubscriber(U, monthlyIos({ unsubscribe_detected_at: PAST }), { now });
    expect(r.app_store).toMatchObject({ tier: "scribe", status: "active", will_renew: false });
  });

  it("expired → Draft", () => {
    expect(storeRowsFromSubscriber(U, monthlyIos({ expires_date: PAST }), { now }).app_store).toMatchObject({ tier: "draft", status: "expired" });
  });

  it("billing issue in the grace period stays Scribe until grace ends", () => {
    const r = storeRowsFromSubscriber(U, monthlyIos({ expires_date: PAST, grace_period_expires_date: FUTURE, billing_issues_detected_at: PAST }), { now });
    expect(r.app_store).toMatchObject({ tier: "scribe", status: "billing_issue", period_end: FUTURE });
  });

  it("refunded → Draft", () => {
    expect(storeRowsFromSubscriber(U, monthlyIos({ refunded_at: PAST }), { now }).app_store).toMatchObject({ tier: "draft", status: "refunded" });
  });

  it("Play yearly (subscription:base-plan id)", () => {
    const sub: RcSubscriber = { subscriptions: { "justnoted_scribe:yearly": { store: "play_store", expires_date: FUTURE, period_type: "normal" } } };
    expect(storeRowsFromSubscriber(U, sub, { now }).play_store).toMatchObject({ tier: "scribe", product_id: "justnoted_scribe:yearly" });
  });

  it("recognises justnoted_scribe* products with no entitlement attached; bare scribe* still works; lookalikes don't", () => {
    const only = (pid: string, store: "play_store" | "app_store") =>
      storeRowsFromSubscriber(U, { subscriptions: { [pid]: { store, expires_date: FUTURE, period_type: "normal" } } }, { now })[store];
    expect(only("justnoted_scribe:monthly", "play_store")).toMatchObject({ tier: "scribe" });
    expect(only("justnoted_scribe_yearly", "app_store")).toMatchObject({ tier: "scribe" });
    expect(only("scribe:monthly", "play_store")).toMatchObject({ tier: "scribe" });
    expect(only("justnoted_scribbles", "play_store")).toBeNull();
    expect(only("other_justnoted_scribe", "app_store")).toBeNull();
  });

  it("sandbox purchases count only when allowed", () => {
    expect(storeRowsFromSubscriber(U, monthlyIos({ is_sandbox: true }), { now }).app_store).toBeNull();
    expect(storeRowsFromSubscriber(U, monthlyIos({ is_sandbox: true }), { now, allowSandbox: true }).app_store?.tier).toBe("scribe");
  });

  it("the latest of several subscriptions in one store wins (monthly → yearly)", () => {
    const sub: RcSubscriber = {
      subscriptions: {
        justnoted_scribe_monthly: { store: "app_store", expires_date: PAST },
        justnoted_scribe_yearly: { store: "app_store", expires_date: "2027-12-01T00:00:00Z" },
      },
    };
    expect(storeRowsFromSubscriber(U, sub, { now }).app_store).toMatchObject({ product_id: "justnoted_scribe_yearly", tier: "scribe" });
  });

  it("ignores Stripe/promotional entries and other products", () => {
    const sub: RcSubscriber = { subscriptions: { rc_promo_scribe: { store: "promotional", expires_date: FUTURE }, other_thing: { store: "app_store", expires_date: FUTURE } } };
    expect(storeRowsFromSubscriber(U, sub, { now })).toEqual({ app_store: null, play_store: null });
  });
});

describe("intervalOf", () => {
  it("month / year from the product id", () => {
    expect(intervalOf("justnoted_scribe_monthly")).toBe("month");
    expect(intervalOf("justnoted_scribe:yearly")).toBe("year");
    expect(intervalOf(null)).toBeNull();
  });
});

describe("syncStoreSources", () => {
  it("a purchase on a Draft account makes the account Scribe, owned by the store", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    await syncStoreSources(db.client, U, async () => monthlyIos(), { now: NOW, env: ENV, preferPurchase: true });
    const row = db.row("subscriptions", U);
    expect(row).toMatchObject({ tier: "scribe", plan_source: "app_store", current_period_end: FUTURE });
    expect(resolvePlanTier(row, NOW.getTime())).toBe("scribe");
  });

  it("a store subscription RevenueCat no longer lists lapses", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    await syncStoreSources(db.client, U, async () => monthlyIos(), { now: NOW, env: ENV });
    await syncStoreSources(db.client, U, async () => ({}), { now: NOW, env: ENV });
    expect(resolvePlanTier(db.row("subscriptions", U), NOW.getTime())).toBe("draft");
    expect(db.rows("subscription_sources")[0]).toMatchObject({ source: "app_store", tier: "draft", status: "expired" });
  });

  it("a store lapse doesn't downgrade a Stripe subscriber (paid is paid)", async () => {
    const db = fakeSupabase({
      subscriptions: [{ user_id: U, tier: "scribe", status: "active", plan_source: "stripe", stripe_subscription_id: "sub_1", stripe_customer_id: "cus_1" }],
    });
    await syncStoreSources(db.client, U, async () => monthlyIos({ expires_date: PAST }), { now: NOW, env: ENV });
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "stripe", stripe_subscription_id: "sub_1" });
  });

  it("comp while the store plan is active, store lapses → still Scribe (manual takes over)", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    await syncStoreSources(db.client, U, async () => monthlyIos(), { now: NOW, env: ENV });
    const { grantManualScribe } = await import("@/lib/manual-scribe");
    expect((await grantManualScribe(db.client, U, null, NOW)).success).toBe(true);
    expect(db.row("subscriptions", U).plan_source).toBe("app_store");
    await syncStoreSources(db.client, U, async () => monthlyIos({ expires_date: PAST }), { now: NOW, env: ENV });
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "manual" });
  });

  it("never syncs an anonymous RevenueCat id", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    const fetch = vi.fn(async () => monthlyIos());
    expect(await syncStoreSources(db.client, "$RCAnonymousID:abc", fetch, { now: NOW, env: ENV })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("webhook", () => {
  it("authorization: exact secret, raw or Bearer", () => {
    expect(webhookAuthorized("whsec_rc", "whsec_rc")).toBe(true);
    expect(webhookAuthorized("Bearer whsec_rc", "whsec_rc")).toBe(true);
    expect(webhookAuthorized("whsec_rcx", "whsec_rc")).toBe(false);
    expect(webhookAuthorized(null, "whsec_rc")).toBe(false);
    expect(webhookAuthorized("anything", undefined)).toBe(false);
  });

  it("accounts named by an event (transfers name both sides; anonymous ids dropped)", () => {
    expect(accountsInEvent({ app_user_id: U, aliases: [U, "$RCAnonymousID:x"] })).toEqual([U]);
    expect(accountsInEvent({ type: "TRANSFER", transferred_from: [U], transferred_to: [OTHER] }).sort()).toEqual([U, OTHER].sort());
  });

  const deps = (db: ReturnType<typeof fakeSupabase>, sub: RcSubscriber = monthlyIos()) => ({
    svc: db.client,
    fetchSubscriber: vi.fn(async () => sub),
    env: ENV,
    now: NOW,
  });

  it("401 with a wrong secret, and writes nothing", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    const r = await handleRevenueCatWebhook("nope", { event: { type: "INITIAL_PURCHASE", app_user_id: U } }, deps(db));
    expect(r.status).toBe(401);
    expect(db.writes).toHaveLength(0);
  });

  it("500 when not configured (RevenueCat retries)", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    expect((await handleRevenueCatWebhook("whsec_rc", { event: {} }, { ...deps(db), env: {} })).status).toBe(500);
    expect((await handleRevenueCatWebhook("whsec_rc", { event: {} }, { ...deps(db), fetchSubscriber: null })).status).toBe(500);
  });

  it("TEST events are acknowledged", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    expect(await handleRevenueCatWebhook("whsec_rc", { event: { type: "TEST" } }, deps(db))).toMatchObject({ status: 200, outcome: "test" });
  });

  it("INITIAL_PURCHASE: re-reads the subscriber (not the event body) and grants Scribe", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    const d = deps(db);
    const r = await handleRevenueCatWebhook("whsec_rc", { event: { id: "e1", type: "INITIAL_PURCHASE", app_user_id: U, expiration_at_ms: 0 } }, d);
    expect(r).toMatchObject({ status: 200, synced: [U] });
    expect(d.fetchSubscriber).toHaveBeenCalledWith(U);
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "app_store" });
  });

  it("a duplicate or out-of-order event changes nothing further", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    const d = deps(db);
    await handleRevenueCatWebhook("whsec_rc", { event: { type: "RENEWAL", app_user_id: U } }, d);
    const before = JSON.stringify(db.row("subscriptions", U));
    const writes = db.writes.filter((w) => w.table === "subscriptions").length;
    await handleRevenueCatWebhook("whsec_rc", { event: { type: "INITIAL_PURCHASE", app_user_id: U } }, d);
    expect(JSON.stringify(db.row("subscriptions", U))).toBe(before);
    expect(db.writes.filter((w) => w.table === "subscriptions").length).toBe(writes);
  });

  it("EXPIRATION → Draft", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    await handleRevenueCatWebhook("whsec_rc", { event: { type: "INITIAL_PURCHASE", app_user_id: U } }, deps(db));
    await handleRevenueCatWebhook("whsec_rc", { event: { type: "EXPIRATION", app_user_id: U } }, deps(db, monthlyIos({ expires_date: PAST })));
    expect(resolvePlanTier(db.row("subscriptions", U), NOW.getTime())).toBe("draft");
  });

  it("an event for an anonymous user only is a no-op", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    expect(await handleRevenueCatWebhook("whsec_rc", { event: { type: "INITIAL_PURCHASE", app_user_id: "$RCAnonymousID:1" } }, deps(db))).toMatchObject({ status: 200, outcome: "no_accounts" });
  });

  it("400 without an event", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    expect((await handleRevenueCatWebhook("whsec_rc", null, deps(db))).status).toBe(400);
  });
});

describe("revenueCatFetcher", () => {
  it("null without the secret key", () => {
    expect(revenueCatFetcher({})).toBeNull();
  });
  it("GETs /v1/subscribers/{id} with the secret key", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ subscriber: monthlyIos() }), { status: 200 }));
    const fetcher = revenueCatFetcher({ REVENUECAT_SECRET_API_KEY: "sk_test" }, f as unknown as typeof fetch)!;
    expect((await fetcher(U)).subscriptions?.justnoted_scribe_monthly?.store).toBe("app_store");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.revenuecat.com/v1/subscribers/${U}`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test");
  });
  it("throws on an error answer (the webhook then answers 500 and RevenueCat retries)", async () => {
    const f = vi.fn(async () => new Response("no", { status: 503 }));
    await expect(revenueCatFetcher({ REVENUECAT_SECRET_API_KEY: "k" }, f as unknown as typeof fetch)!(U)).rejects.toThrow("503");
  });
});
