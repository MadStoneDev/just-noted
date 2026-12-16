import { describe, expect, it } from "vitest";
import { billingStatusFor, iapConfig, platformOf } from "@/lib/billing-status";
import type { SourceRow } from "@/lib/subscription-sources";

const NOW = new Date("2026-12-04T00:00:00Z").getTime();
const FUTURE = "2027-01-04T00:00:00Z";
const ON = { ios: true, android: true };
const store = (source: "app_store" | "play_store", extra: Partial<SourceRow> = {}): SourceRow => ({
  user_id: "u", source, tier: "scribe", status: "active", period_end: FUTURE, will_renew: true, product_id: source === "app_store" ? "justnoted_scribe_monthly" : "justnoted_scribe:yearly", ...extra,
});

describe("iapConfig / platformOf", () => {
  it("per-platform switch, off unless set to 1", () => {
    expect(iapConfig({})).toEqual({ ios: false, android: false });
    expect(iapConfig({ IAP_ANDROID: "1" })).toEqual({ ios: false, android: true });
    expect(iapConfig({ IAP_IOS: "1", IAP_ANDROID: "1" })).toEqual({ ios: true, android: true });
    expect(iapConfig({ IAP_IOS: "true" })).toEqual({ ios: false, android: false });
  });
  it("platform", () => {
    expect(platformOf("ios")).toBe("ios");
    expect(platformOf("web")).toBeNull();
  });
});

describe("billingStatusFor: the paywall guard (no double billing)", () => {
  it("a Draft account may buy when in-app purchase is on", () => {
    const s = billingStatusFor({ row: null, sources: [], platform: "android", iap: ON, now: NOW });
    expect(s).toMatchObject({ tier: "draft", canPurchase: true, block: null, iap: true });
  });

  it("in-app purchase switched off → no purchase", () => {
    const s = billingStatusFor({ row: null, sources: [], platform: "ios", iap: { ios: false, android: true }, now: NOW });
    expect(s).toMatchObject({ canPurchase: false, block: "iap_off", iap: false });
  });

  it("a Stripe (web) subscriber is never offered a store purchase", () => {
    const row = { tier: "scribe", status: "active", plan_source: "stripe", current_period_end: FUTURE, stripe_subscription_id: "sub_1" };
    const s = billingStatusFor({ row, sources: [], platform: "android", iap: ON, now: NOW });
    expect(s).toMatchObject({ tier: "scribe", owner: "stripe", canPurchase: false, block: "already_scribe" });
    // The app shows no price, product or interval for a web plan.
    expect(s.plan).toMatchObject({ interval: null, productId: null, periodEnd: FUTURE, willRenew: true });
  });

  it("bought on iPhone, opened on Android → Scribe, no buy button", () => {
    const row = { tier: "scribe", status: "active", plan_source: "app_store", current_period_end: FUTURE };
    const s = billingStatusFor({ row, sources: [store("app_store")], platform: "android", iap: ON, now: NOW });
    expect(s).toMatchObject({ owner: "app_store", canPurchase: false, block: "already_scribe" });
    expect(s.plan).toMatchObject({ interval: "month", productId: "justnoted_scribe_monthly" });
  });

  it("a comped account can't buy", () => {
    const row = { tier: "scribe", status: "active", plan_source: "manual", comp_until: FUTURE };
    const s = billingStatusFor({ row, sources: [], platform: "ios", iap: ON, now: NOW });
    expect(s).toMatchObject({ owner: "manual", canPurchase: false, block: "already_scribe" });
    expect(s.plan).toMatchObject({ compUntil: FUTURE, periodEnd: null, willRenew: null });
  });

  it("a past-due Stripe subscription blocks a store purchase (fix it, don't buy twice)", () => {
    const row = { tier: "scribe", status: "past_due", plan_source: "stripe", stripe_subscription_id: "sub_1" };
    const s = billingStatusFor({ row, sources: [], platform: "android", iap: ON, now: NOW });
    expect(s).toMatchObject({ tier: "draft", canPurchase: false, block: "billing_issue" });
  });

  it("cancelled store plan: Scribe until the period end, won't renew", () => {
    const row = { tier: "scribe", status: "active", plan_source: "play_store", current_period_end: FUTURE, cancel_at_period_end: true };
    const s = billingStatusFor({ row, sources: [store("play_store", { will_renew: false })], platform: "android", iap: ON, now: NOW });
    expect(s).toMatchObject({ tier: "scribe", canPurchase: false });
    expect(s.plan).toMatchObject({ willRenew: false, periodEnd: FUTURE, interval: "year" });
  });

  it("store billing grace shows a billing issue", () => {
    const row = { tier: "scribe", status: "active", plan_source: "app_store", current_period_end: FUTURE };
    const s = billingStatusFor({ row, sources: [store("app_store", { status: "billing_issue" })], platform: "ios", iap: ON, now: NOW });
    expect(s.plan.billingIssue).toBe(true);
  });

  it("no platform → no purchase", () => {
    expect(billingStatusFor({ row: null, sources: [], platform: null, iap: ON, now: NOW }).block).toBe("unknown_platform");
  });

  it("flags two paying sources", () => {
    const row = { tier: "scribe", status: "active", plan_source: "stripe", stripe_subscription_id: "s" };
    const s = billingStatusFor({ row, sources: [store("app_store"), { ...store("app_store"), source: "stripe" }], platform: "ios", iap: ON, now: NOW });
    expect(s.doubleBilled).toBe(true);
  });
});
