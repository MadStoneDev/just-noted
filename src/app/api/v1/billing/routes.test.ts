// Route tests for milestone (f): the paywall guard, the post-purchase sync,
// the iap switch in /config and the RevenueCat webhook route.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableFake } from "@/lib/table-fake.testutil";
import { fakeSupabase } from "@/lib/fake-supabase.testutil";

const U = "3f1c2b9a-1111-4222-8333-444455556666";
const FUTURE = "2027-01-04T00:00:00Z";
let auth: ReturnType<typeof tableFake>;
let db: ReturnType<typeof fakeSupabase>;
vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 1, resetAt: 0 }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => auth.client }));
vi.mock("@/utils/supabase/server", () => ({ createServiceRoleClient: () => db.client, runAsBearer: (_: unknown, fn: () => unknown) => fn() }));

import * as statusRoute from "./status/route";
import * as syncRoute from "./sync/route";
import * as configRoute from "../config/route";
import * as webhookRoute from "../../webhooks/revenuecat/route";

const req = (method: string, path: string, body?: unknown, token: string | null = "tok") =>
  new Request(`https://x.test${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const rcSubscriber = (expires = FUTURE) => ({
  subscriber: { subscriptions: { justnoted_scribe_monthly: { store: "play_store", expires_date: expires, period_type: "normal" } } },
});

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://sb.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("IAP_IOS", "");
  vi.stubEnv("IAP_ANDROID", "1");
  vi.stubEnv("REVENUECAT_SECRET_API_KEY", "sk_rc");
  vi.stubEnv("REVENUECAT_WEBHOOK_SECRET", "whsec_rc");
  auth = tableFake({}, { userId: U });
  db = fakeSupabase({ subscriptions: [] });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rcSubscriber()), { status: 200 })));
});

describe("GET /api/v1/config", () => {
  it("reports the in-app purchase switch per platform", async () => {
    const body = await (await configRoute.GET()).json();
    expect(body.iap).toEqual({ ios: false, android: true });
    expect(body.realtime).toBeDefined();
  });
});

describe("GET /api/v1/billing/status", () => {
  it("401 without a token", async () => {
    expect((await statusRoute.GET(req("GET", "/api/v1/billing/status?platform=android", undefined, null))).status).toBe(401);
  });

  it("a Draft account on Android with IAP on may buy", async () => {
    const body = await (await statusRoute.GET(req("GET", "/api/v1/billing/status?platform=android"))).json();
    expect(body).toMatchObject({ success: true, tier: "draft", canPurchase: true, iap: true });
  });

  it("IAP off on iOS → no purchase", async () => {
    const body = await (await statusRoute.GET(req("GET", "/api/v1/billing/status?platform=ios"))).json();
    expect(body).toMatchObject({ canPurchase: false, block: "iap_off" });
  });

  it("a web subscriber gets no buy button", async () => {
    db = fakeSupabase({ subscriptions: [{ user_id: U, tier: "scribe", status: "active", plan_source: "stripe", stripe_subscription_id: "sub_1", current_period_end: FUTURE }] });
    const body = await (await statusRoute.GET(req("GET", "/api/v1/billing/status?platform=android"))).json();
    expect(body).toMatchObject({ tier: "scribe", owner: "stripe", canPurchase: false, block: "already_scribe" });
  });
});

describe("POST /api/v1/billing/sync", () => {
  it("after a purchase: reads RevenueCat for this caller and answers Scribe at once", async () => {
    const res = await syncRoute.POST(req("POST", "/api/v1/billing/sync", { platform: "android" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ tier: "scribe", owner: "play_store", canPurchase: false, plan: { interval: "month", willRenew: true } });
    const url = String((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]);
    expect(url).toBe(`https://api.revenuecat.com/v1/subscribers/${U}`);
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "play_store" });
  });

  it("502 when RevenueCat can't be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    expect((await syncRoute.POST(req("POST", "/api/v1/billing/sync", { platform: "android" }))).status).toBe(502);
  });

  it("401 without a token", async () => {
    expect((await syncRoute.POST(req("POST", "/api/v1/billing/sync", {}, null))).status).toBe(401);
  });
});

describe("POST /api/webhooks/revenuecat", () => {
  const hook = (authz: string | null, body: unknown) =>
    new Request("https://x.test/api/webhooks/revenuecat", {
      method: "POST",
      headers: { ...(authz ? { Authorization: authz } : {}), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("401 with the wrong secret", async () => {
    expect((await webhookRoute.POST(hook("Bearer wrong", { event: { type: "INITIAL_PURCHASE", app_user_id: U } }))).status).toBe(401);
    expect(db.writes).toHaveLength(0);
  });

  it("500 when the secret isn't set", async () => {
    vi.stubEnv("REVENUECAT_WEBHOOK_SECRET", "");
    expect((await webhookRoute.POST(hook("whsec_rc", { event: { type: "TEST" } }))).status).toBe(500);
  });

  it("a purchase event grants Scribe; an expiry takes it away", async () => {
    expect((await webhookRoute.POST(hook("whsec_rc", { event: { type: "INITIAL_PURCHASE", app_user_id: U } }))).status).toBe(200);
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "play_store" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rcSubscriber("2026-01-01T00:00:00Z")), { status: 200 })));
    await webhookRoute.POST(hook("whsec_rc", { event: { type: "EXPIRATION", app_user_id: U } }));
    expect(db.row("subscriptions", U)).toMatchObject({ plan_source: "play_store", status: "expired" });
  });

  it("works with in-app purchase switched off (existing subscribers keep syncing)", async () => {
    vi.stubEnv("IAP_ANDROID", "");
    expect((await webhookRoute.POST(hook("whsec_rc", { event: { type: "RENEWAL", app_user_id: U } }))).status).toBe(200);
    expect(db.row("subscriptions", U).tier).toBe("scribe");
  });
});
