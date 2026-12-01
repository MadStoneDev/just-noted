import { describe, expect, it } from "vitest";
import { tableFake } from "./table-fake.testutil";
import { getPlanInfo, getTrashRetention } from "./plan-service";
import { PLANS } from "./plans";

const U = "u1";
const db = (tables: Record<string, any[]>) => ({ supabase: tableFake(tables).client as any, userId: U });

describe("getTrashRetention", () => {
  it("Draft: 30 days, no grace", async () => {
    expect(await getTrashRetention(db({}))).toEqual({ tier: "draft", retentionDays: 30, scribeRetentionPref: 60, graceAnchor: null });
  });

  it("Scribe honours the 90-day preference", async () => {
    const sub = { user_id: U, tier: "scribe", status: "active", trash_retention_days: 90, current_period_end: "2027-01-01T00:00:00Z" };
    expect(await getTrashRetention(db({ subscriptions: [sub] }))).toEqual({ tier: "scribe", retentionDays: 90, scribeRetentionPref: 90, graceAnchor: null });
  });

  it("a lapsed Scribe gets the Draft window anchored at the period end", async () => {
    const sub = { user_id: U, tier: "scribe", status: "canceled", trash_retention_days: 90, current_period_end: "2026-11-01T00:00:00Z" };
    expect(await getTrashRetention(db({ subscriptions: [sub] }))).toMatchObject({ tier: "draft", retentionDays: 30, graceAnchor: "2026-11-01T00:00:00Z" });
  });
});

describe("getPlanInfo", () => {
  it("returns the plan config for the tier and the notebook count", async () => {
    const r = await getPlanInfo(db({ notebooks: [{ id: "a", owner: U }, { id: "b", owner: U }, { id: "c", owner: "x" }] }));
    expect(r).toEqual({
      tier: "draft",
      limits: PLANS.draft.limits,
      retention: { ...PLANS.draft.retention, retentionDays: 30, scribeRetentionPref: 60, graceAnchor: null },
      features: PLANS.draft.features,
      notebookCount: 2,
    });
  });
});
