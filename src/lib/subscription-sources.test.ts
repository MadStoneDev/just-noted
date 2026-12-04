import { describe, expect, it, vi } from "vitest";
import {
  recomputeSubscription,
  resolveSubscription,
  sourceFromLegacyRow,
  sourceIsActive,
  writeSource,
  type CurrentRow,
  type SourceRow,
} from "@/lib/subscription-sources";
import { resolvePlanTier } from "@/lib/subscription";
import { fakeSupabase } from "@/lib/fake-supabase.testutil";

const NOW = new Date("2026-12-04T00:00:00Z");
const FUTURE = "2027-01-04T00:00:00.000Z";
const LATER = "2027-12-04T00:00:00.000Z";
const PAST = "2026-11-01T00:00:00.000Z";
const U = "u1";

const src = (source: SourceRow["source"], extra: Partial<SourceRow> = {}): SourceRow => ({
  user_id: U,
  source,
  tier: "scribe",
  status: "active",
  period_end: source === "manual" ? null : FUTURE,
  will_renew: true,
  ...extra,
});

describe("sourceIsActive", () => {
  const now = NOW.getTime();
  it("manual: Scribe until comp_until, not once revoked", () => {
    expect(sourceIsActive(src("manual"), now)).toBe(true);
    expect(sourceIsActive(src("manual", { comp_until: FUTURE }), now)).toBe(true);
    expect(sourceIsActive(src("manual", { comp_until: PAST }), now)).toBe(false);
    expect(sourceIsActive(src("manual", { tier: "draft", status: "revoked" }), now)).toBe(false);
  });
  it("stripe: active or trialing", () => {
    expect(sourceIsActive(src("stripe", { status: "trialing" }), now)).toBe(true);
    expect(sourceIsActive(src("stripe", { status: "past_due" }), now)).toBe(false);
    expect(sourceIsActive(src("stripe", { status: "canceled", tier: "draft" }), now)).toBe(false);
  });
  it("stores: active, trial or billing grace, and only until the period end", () => {
    expect(sourceIsActive(src("app_store"), now)).toBe(true);
    expect(sourceIsActive(src("play_store", { status: "billing_issue" }), now)).toBe(true);
    expect(sourceIsActive(src("play_store", { status: "active", period_end: PAST }), now)).toBe(false);
    expect(sourceIsActive(src("app_store", { status: "expired", tier: "draft" }), now)).toBe(false);
  });
  it("a cancelled store plan stays Scribe until its period ends", () => {
    expect(sourceIsActive(src("app_store", { will_renew: false }), now)).toBe(true);
  });
});

describe("resolveSubscription (PLAN.md §5 steps 1–4)", () => {
  const now = NOW.getTime();
  it("the current owner stays owner while active; another source's lapse changes nothing", () => {
    const r = resolveSubscription([src("app_store"), src("stripe", { status: "canceled", tier: "draft" })], { plan_source: "app_store" }, { now });
    expect(r.row).toMatchObject({ tier: "scribe", plan_source: "app_store", current_period_end: FUTURE });
  });

  it("owner lapses with another source active → ownership transfers, stays Scribe", () => {
    const r = resolveSubscription([src("stripe", { status: "canceled", tier: "draft" }), src("play_store")], { plan_source: "stripe" }, { now });
    expect(r.row).toMatchObject({ tier: "scribe", plan_source: "play_store", stripe_subscription_id: null });
  });

  it("owner lapses with nothing else → Draft, owner stays the last source", () => {
    const r = resolveSubscription([src("app_store", { status: "expired", tier: "draft", period_end: PAST })], { plan_source: "app_store" }, { now });
    expect(r.row).toMatchObject({ tier: "draft", plan_source: "app_store", status: "expired" });
    expect(resolvePlanTier(r.row, now)).toBe("draft");
  });

  it("manual + store both active, manual removed → store takes over", () => {
    const r = resolveSubscription([src("manual", { tier: "draft", status: "revoked" }), src("app_store")], { plan_source: "manual" }, { now });
    expect(r.row).toMatchObject({ tier: "scribe", plan_source: "app_store" });
  });

  it("transfer priority: manual first, then the latest period end", () => {
    const lapsed = src("stripe", { status: "canceled", tier: "draft" });
    expect(resolveSubscription([lapsed, src("app_store", { period_end: FUTURE }), src("play_store", { period_end: LATER })], { plan_source: "stripe" }, { now }).row.plan_source).toBe("play_store");
    expect(resolveSubscription([lapsed, src("play_store", { period_end: LATER }), src("manual")], { plan_source: "stripe" }, { now }).row.plan_source).toBe("manual");
  });

  it("a just-bought source becomes the owner (prefer)", () => {
    const r = resolveSubscription([src("manual"), src("stripe")], { plan_source: "manual" }, { now, prefer: "stripe" });
    expect(r.row.plan_source).toBe("stripe");
  });

  it("a cancelled store plan: Scribe, cancel_at_period_end, ends on the period end", () => {
    const r = resolveSubscription([src("play_store", { will_renew: false })], null, { now });
    expect(r.row).toMatchObject({ tier: "scribe", cancel_at_period_end: true, current_period_end: FUTURE });
  });

  it("a store in billing grace reads as active Scribe", () => {
    const r = resolveSubscription([src("app_store", { status: "billing_issue" })], null, { now });
    expect(r.row.status).toBe("active");
    expect(resolvePlanTier(r.row, now)).toBe("scribe");
  });

  it("flags two paying sources at once (double billing)", () => {
    expect(resolveSubscription([src("stripe"), src("app_store")], { plan_source: "stripe" }, { now }).doubleBilled).toBe(true);
    expect(resolveSubscription([src("manual"), src("app_store")], { plan_source: "app_store" }, { now }).doubleBilled).toBe(false);
  });

  it("a revoked manual grant with nothing else hands the row back to Stripe", () => {
    const r = resolveSubscription([src("manual", { tier: "draft", status: "revoked" })], { plan_source: "manual" }, { now });
    expect(r.row).toMatchObject({ tier: "draft", plan_source: "stripe", status: "cancelled" });
  });
});

describe("backfill: recomputing an existing row gives it back unchanged", () => {
  const rows: CurrentRow[] = [
    { tier: "scribe", status: "active", plan_source: "stripe", current_period_end: FUTURE, cancel_at_period_end: false, stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1", stripe_price_id: "price_m" },
    { tier: "scribe", status: "active", plan_source: "stripe", current_period_end: FUTURE, cancel_at_period_end: true, stripe_customer_id: "cus_2", stripe_subscription_id: "sub_2", stripe_price_id: null },
    { tier: "draft", status: "canceled", plan_source: "stripe", current_period_end: PAST, cancel_at_period_end: false, stripe_customer_id: "cus_3", stripe_subscription_id: "sub_3", stripe_price_id: "price_m" },
    { tier: "scribe", status: "active", plan_source: "manual", comp_until: null, stripe_customer_id: null, stripe_subscription_id: null },
    { tier: "scribe", status: "active", plan_source: "manual", comp_until: FUTURE, stripe_customer_id: "cus_4", stripe_subscription_id: null },
    { tier: "draft", status: "active", plan_source: "stripe", stripe_customer_id: null, stripe_subscription_id: null },
    { tier: "scribe", status: "past_due", plan_source: "stripe", current_period_end: FUTURE, stripe_customer_id: "cus_5", stripe_subscription_id: "sub_5", stripe_price_id: "price_y" },
  ];
  rows.forEach((row, i) => {
    it(`row ${i + 1} (${row.plan_source}, ${row.tier}, ${row.status})`, async () => {
      const db = fakeSupabase({ subscriptions: [{ user_id: U, ...row }] });
      await recomputeSubscription(db.client, U, { now: NOW });
      // The source row was backfilled; the resolved row wasn't rewritten.
      expect(db.rows("subscription_sources")).toHaveLength(1);
      expect(db.writes.filter((w) => w.table === "subscriptions")).toHaveLength(0);
      expect(resolvePlanTier(db.row("subscriptions", U), NOW.getTime())).toBe(resolvePlanTier(row, NOW.getTime()));
    });
  });

  it("the legacy mapping", () => {
    expect(sourceFromLegacyRow(U, rows[0])).toMatchObject({ source: "stripe", external_subscription_id: "sub_1", product_id: "price_m", will_renew: true });
    expect(sourceFromLegacyRow(U, rows[4])).toMatchObject({ source: "manual", status: "active", comp_until: FUTURE, external_customer_id: null });
  });
});

describe("writeSource", () => {
  it("a store purchase on a Draft account makes it Scribe, owned by the store", async () => {
    const db = fakeSupabase({ subscriptions: [{ user_id: U, tier: "draft", status: "canceled", plan_source: "stripe", stripe_customer_id: "cus_1" }] });
    await writeSource(db.client, src("app_store", { product_id: "justnoted_scribe_monthly" }), { now: NOW, prefer: "app_store" });
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", status: "active", plan_source: "app_store", stripe_customer_id: "cus_1", current_period_end: FUTURE });
    expect(db.rows("subscription_sources").map((r) => r.source).sort()).toEqual(["app_store", "stripe"]);
  });

  it("backfills a manual grant before writing another source, so the comp isn't lost", async () => {
    const db = fakeSupabase({ subscriptions: [{ user_id: U, tier: "scribe", status: "active", plan_source: "manual" }] });
    await writeSource(db.client, src("play_store", { status: "expired", tier: "draft", period_end: PAST }), { now: NOW });
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "manual" });
  });

  it("only writes its own source's row", async () => {
    const db = fakeSupabase({
      subscriptions: [{ user_id: U, tier: "scribe", status: "active", plan_source: "stripe", stripe_subscription_id: "sub_1" }],
      subscription_sources: [src("stripe", { external_subscription_id: "sub_1" })],
    });
    await writeSource(db.client, { user_id: U, source: "app_store", tier: "draft", status: "expired" }, { now: NOW });
    expect(db.rows("subscription_sources").find((r) => r.source === "stripe")).toMatchObject({ status: "active", tier: "scribe" });
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "stripe", stripe_subscription_id: "sub_1" });
  });

  it("creates the subscriptions row for a user who never had one", async () => {
    const db = fakeSupabase({ subscriptions: [] });
    await writeSource(db.client, src("play_store", { product_id: "justnoted_scribe:yearly" }), { now: NOW });
    expect(db.row("subscriptions", U)).toMatchObject({ tier: "scribe", plan_source: "play_store" });
  });

  it("logs an alert when two paying sources are active", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = fakeSupabase({ subscriptions: [], subscription_sources: [src("stripe")] });
    await writeSource(db.client, src("app_store"), { now: NOW });
    expect(err.mock.calls.some((c) => String(c[0]).includes("ALERT"))).toBe(true);
    err.mockRestore();
  });
});
