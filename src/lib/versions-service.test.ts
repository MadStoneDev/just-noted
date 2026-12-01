import { afterEach, describe, expect, it, vi } from "vitest";
import { tableFake } from "./table-fake.testutil";
import { getVersions, saveVersion } from "./versions-service";
import { PLANS } from "./plans";

const U = "u1";
const scribe = { user_id: U, tier: "scribe", status: "active", plan_source: "stripe" };
const v = (i: number, extra: Record<string, unknown> = {}) => ({
  id: `v${i}`,
  note_id: "n1",
  author: U,
  title: `t${i}`,
  content: `c${i}`,
  content_format: "markdown",
  reason: "autosave",
  created_at: `2026-01-${String(i).padStart(2, "0")}T00:00:00.000Z`,
  ...extra,
});

function setup(tables: Record<string, any[]>) {
  const f = tableFake(tables);
  return { f, auth: async () => ({ supabase: f.client as any, userId: U }) };
}

describe("getVersions", () => {
  it("Draft: newest first, the range is ignored (canFilter false)", async () => {
    const { auth } = setup({ note_versions: [v(1), v(2), v(3), v(4, { author: "other" })] });
    const r = await getVersions(auth, "n1", { from: "2026-01-02T00:00:00Z" });
    expect(r.canFilter).toBe(false);
    expect(r.versions.map((x) => x.id)).toEqual(["v3", "v2", "v1"]);
  });

  it("Scribe: the range filter applies", async () => {
    const { auth } = setup({ note_versions: [v(1), v(2), v(3)], subscriptions: [scribe] });
    const r = await getVersions(auth, "n1", { from: "2026-01-02T00:00:00.000Z", to: "2026-01-02T23:00:00.000Z" });
    expect(r.canFilter).toBe(true);
    expect(r.versions.map((x) => x.id)).toEqual(["v2"]);
  });

  it("capped at the plan's autosave cap", async () => {
    const cap = PLANS.draft.limits.autosaveVersionCap;
    const rows = Array.from({ length: cap + 5 }, (_, i) => v(1, { id: `v${i}`, created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }));
    const { auth } = setup({ note_versions: rows });
    expect((await getVersions(auth, "n1")).versions).toHaveLength(cap);
  });

  it("a database error: empty for the web, flagged for the API", async () => {
    const { f, auth } = setup({ note_versions: [v(1)] });
    f.fail("note_versions", "select");
    expect(await getVersions(auth, "n1")).toEqual({ success: true, versions: [], canFilter: false, failed: true });
  });
});

describe("saveVersion", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("inserts the snapshot with its reason and note version", async () => {
    const { f, auth } = setup({ note_versions: [] });
    expect(await saveVersion(auth, "n1", "T", "C", "html", "safety", 7)).toEqual({ success: true });
    expect(f.rows("note_versions")[0]).toMatchObject({ note_id: "n1", author: U, title: "T", content: "C", content_format: "html", reason: "safety", note_version: 7 });
  });

  it("trims autosaves to the cap only when trimming is enabled; never other reasons", async () => {
    const cap = PLANS.draft.limits.autosaveVersionCap;
    const rows = () => [
      ...Array.from({ length: cap + 3 }, (_, i) => v(1, { id: `a${i}`, created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })),
      v(1, { id: "conflict", reason: "conflict" }),
    ];
    let s = setup({ note_versions: rows() });
    vi.stubEnv("VERSION_HISTORY_TRIM_ENABLED", "");
    await saveVersion(s.auth, "n1", "t", "c");
    expect(s.f.rows("note_versions")).toHaveLength(cap + 5);

    s = setup({ note_versions: rows() });
    vi.stubEnv("VERSION_HISTORY_TRIM_ENABLED", "true");
    await saveVersion(s.auth, "n1", "t", "c");
    const left = s.f.rows("note_versions");
    expect(left.filter((r) => r.reason === "autosave")).toHaveLength(cap);
    expect(left.some((r) => r.id === "conflict")).toBe(true);
    expect(left.some((r) => r.id === "a0")).toBe(false); // the oldest went first

    s = setup({ note_versions: rows() });
    await saveVersion(s.auth, "n1", "t", "c", "markdown", "safety");
    expect(s.f.rows("note_versions")).toHaveLength(cap + 5);
  });

  it("an insert error is a failure", async () => {
    const { f, auth } = setup({ note_versions: [] });
    f.fail("note_versions", "insert");
    expect(await saveVersion(auth, "n1", "t", "c")).toEqual({ success: false });
  });
});
