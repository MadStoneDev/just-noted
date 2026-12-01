import { describe, expect, it } from "vitest";
import { tableFake } from "./table-fake.testutil";
import { assignNoteToNotebook, createNotebook, deleteNotebook, updateNotebook, countNotebooks } from "./notebooks-service";
import { PLANS } from "./plans";

const U = "u1";
const NB = (i: number) => `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  owner: U,
  name: `nb ${id.slice(-2)}`,
  cover_type: "color",
  cover_value: "#000",
  display_order: 0,
  word_goal: 0,
  parent_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});
const scribe = { user_id: U, tier: "scribe", status: "active", plan_source: "stripe" };

function setup(tables: Record<string, any[]>) {
  const f = tableFake(tables);
  const auth = async () => ({ supabase: f.client as any, userId: U });
  return { f, auth };
}

describe("createNotebook", () => {
  it("creates with the next display order and returns core's Notebook shape", async () => {
    const { f, auth } = setup({ notebooks: [row(NB(1), { display_order: 4 })] });
    const r = await createNotebook(auth, { name: "  Ideas ", colour: "blue", isPrivate: true, description: "d" });
    expect(r.success).toBe(true);
    expect(r.notebook).toMatchObject({ name: "Ideas", colour: "blue", isPrivate: true, description: "d", displayOrder: 5, sortIndex: 5, parentId: null, owner: U });
    expect(typeof r.notebook!.createdAt).toBe("number");
    expect(f.rows("notebooks")).toHaveLength(2);
  });

  it("enforces the Draft cap with a limit flag and the web's message", async () => {
    const max = PLANS.draft.limits.maxNotebooks;
    const { f, auth } = setup({ notebooks: Array.from({ length: max }, (_, i) => row(NB(i + 1))) });
    const r = await createNotebook(auth, { name: "One more" });
    expect(r).toEqual({
      success: false,
      error: `You've reached the maximum of ${max} notebooks. Upgrade to Scribe for unlimited notebooks.`,
      limit: "notebooks",
      max,
    });
    expect(f.rows("notebooks")).toHaveLength(max);
  });

  it("Scribe has no cap", async () => {
    const max = PLANS.draft.limits.maxNotebooks;
    const { auth } = setup({ notebooks: Array.from({ length: max }, (_, i) => row(NB(i + 1))), subscriptions: [scribe] });
    expect((await createNotebook(auth, { name: "One more" })).success).toBe(true);
  });

  it("validates the name, description and goal (invalid flag)", async () => {
    const { auth } = setup({ notebooks: [] });
    expect(await createNotebook(auth, { name: "   " })).toMatchObject({ success: false, invalid: true, error: "Notebook name is required" });
    expect(await createNotebook(auth, { name: "x", description: "a".repeat(281) })).toMatchObject({ invalid: true });
    expect(await createNotebook(auth, { name: "x", goal: { type: "daily", target: 0 } })).toMatchObject({ invalid: true, error: "A goal needs a positive target." });
  });

  it("nests one level only", async () => {
    const { auth } = setup({ notebooks: [row(NB(1)), row(NB(2), { parent_id: NB(1) })] });
    expect((await createNotebook(auth, { name: "child", parentId: NB(1) })).notebook?.parentId).toBe(NB(1));
    expect(await createNotebook(auth, { name: "grandchild", parentId: NB(2) })).toMatchObject({ success: false, invalid: true, error: "Cannot nest more than 2 levels deep" });
    expect(await createNotebook(auth, { name: "orphan", parentId: NB(9) })).toMatchObject({ invalid: true, error: "Parent notebook not found" });
  });

  it("not signed in: the web's message", async () => {
    const r = await createNotebook(async () => { throw new Error("User not authenticated"); }, { name: "x" });
    expect(r).toEqual({ success: false, error: "Failed to create notebook: User not authenticated" });
  });
});

describe("updateNotebook", () => {
  it("updates fields and moves to top level with parentId null", async () => {
    const { auth } = setup({ notebooks: [row(NB(1)), row(NB(2), { parent_id: NB(1) })] });
    const r = await updateNotebook(auth, NB(2), { name: "Renamed", parentId: null, sortIndex: 3, colour: "pink" });
    expect(r.notebook).toMatchObject({ name: "Renamed", parentId: null, sortIndex: 3, colour: "pink" });
  });

  it("refuses self-parenting, depth 3 and nesting a notebook with children", async () => {
    const { auth } = setup({ notebooks: [row(NB(1)), row(NB(2), { parent_id: NB(1) }), row(NB(3)), row(NB(4), { parent_id: NB(3) })] });
    expect(await updateNotebook(auth, NB(1), { parentId: NB(1) })).toMatchObject({ invalid: true, error: "A notebook cannot be its own parent" });
    expect(await updateNotebook(auth, NB(3), { parentId: NB(2) })).toMatchObject({ invalid: true, error: "Cannot nest more than 2 levels deep" });
    expect(await updateNotebook(auth, NB(3), { parentId: NB(1) })).toMatchObject({ invalid: true, error: "Cannot nest a notebook that has children" });
  });

  it("a missing notebook is 'not found', not a database error", async () => {
    const { auth } = setup({ notebooks: [] });
    expect(await updateNotebook(auth, NB(1), { name: "x" })).toEqual({ success: false, error: "Notebook not found" });
  });

  it("someone else's notebook is not touched", async () => {
    const { f, auth } = setup({ notebooks: [row(NB(1), { owner: "other" })] });
    expect((await updateNotebook(auth, NB(1), { name: "mine" })).success).toBe(false);
    expect(f.rows("notebooks")[0].name).not.toBe("mine");
  });
});

describe("deleteNotebook / assignNoteToNotebook / countNotebooks", () => {
  it("deletes only the caller's notebook", async () => {
    const { f, auth } = setup({ notebooks: [row(NB(1)), row(NB(2), { owner: "other" })] });
    expect(await deleteNotebook(auth, NB(1))).toEqual({ success: true });
    expect(await deleteNotebook(auth, NB(2))).toEqual({ success: true });
    expect(f.rows("notebooks").map((r) => r.id)).toEqual([NB(2)]);
  });

  it("moves a note into an owned notebook, and out with null", async () => {
    const { f, auth } = setup({ notebooks: [row(NB(1)), row(NB(2), { owner: "other" })], notes: [{ id: "n1", author: U, notebook_id: null }] });
    expect(await assignNoteToNotebook(auth, "n1", NB(1))).toEqual({ success: true });
    expect(f.rows("notes")[0].notebook_id).toBe(NB(1));
    expect(await assignNoteToNotebook(auth, "n1", NB(2))).toEqual({ success: false, error: "Notebook not found or access denied" });
    expect(f.rows("notes")[0].notebook_id).toBe(NB(1));
    expect(await assignNoteToNotebook(auth, "n1", null)).toEqual({ success: true });
    expect(f.rows("notes")[0].notebook_id).toBeNull();
  });

  it("counts the caller's notebooks", async () => {
    const { auth } = setup({ notebooks: [row(NB(1)), row(NB(2)), row(NB(3), { owner: "other" })] });
    expect(await countNotebooks(auth)).toBe(2);
  });
});
