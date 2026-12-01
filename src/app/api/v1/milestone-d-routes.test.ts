// Route tests for the milestone (d) endpoints: bearer auth → the shared
// services over an in-memory Supabase (lib/table-fake.testutil.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableFake } from "@/lib/table-fake.testutil";
import { PLANS } from "@/lib/plans";

let fake: ReturnType<typeof tableFake>;
vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 1, resetAt: 0 }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => fake.client }));

import * as notebooksRoute from "./notebooks/route";
import * as notebookRoute from "./notebooks/[id]/route";
import * as fieldsRoute from "./notes/[id]/fields/route";
import * as versionsRoute from "./notes/[id]/versions/route";
import * as trashRoute from "./notes/trash/route";
import * as planRoute from "./me/plan/route";

const U = "u1";
const id = (i: number) => `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const NOTE = "20000000-0000-4000-8000-000000000001";
const DAY = 86400000;
const nb = (i: number, extra: Record<string, unknown> = {}) => ({
  id: id(i), owner: U, name: `nb${i}`, cover_type: "color", cover_value: "#000", display_order: i, word_goal: 0,
  parent_id: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", ...extra,
});

function req(method: string, path: string, body?: unknown, token: string | null = "tok") {
  return new Request(`https://x.test/api/v1${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const params = (v: string) => ({ params: Promise.resolve({ id: v }) });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://sb.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  fake = tableFake({}, { userId: U });
});

describe("POST /api/v1/notebooks", () => {
  it("401 without a token", async () => {
    const res = await notebooksRoute.POST(req("POST", "/notebooks", { name: "x" }, null));
    expect(res.status).toBe(401);
  });

  it("creates and returns the Notebook", async () => {
    const res = await notebooksRoute.POST(req("POST", "/notebooks", { name: "Ideas", colour: "green", isPrivate: false }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.notebook).toMatchObject({ name: "Ideas", colour: "green", isPrivate: false, owner: U });
  });

  it("the Draft cap is a 403 with limit and max", async () => {
    const max = PLANS.draft.limits.maxNotebooks;
    fake = tableFake({ notebooks: Array.from({ length: max }, (_, i) => nb(i + 1)) }, { userId: U });
    const res = await notebooksRoute.POST(req("POST", "/notebooks", { name: "x" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ success: false, limit: "notebooks", max, error: expect.stringContaining(`maximum of ${max}`) });
  });

  it("bad input is a 400", async () => {
    expect((await notebooksRoute.POST(req("POST", "/notebooks", { name: 3 }))).status).toBe(400);
    expect((await notebooksRoute.POST(req("POST", "/notebooks", { name: "x", colour: "mauve" }))).status).toBe(400);
    expect((await notebooksRoute.POST(req("POST", "/notebooks", { name: " " }))).status).toBe(400);
    fake = tableFake({ notebooks: [nb(1), nb(2, { parent_id: id(1) })] }, { userId: U });
    const deep = await notebooksRoute.POST(req("POST", "/notebooks", { name: "x", parentId: id(2) }));
    expect(deep.status).toBe(400);
    expect((await deep.json()).error).toBe("Cannot nest more than 2 levels deep");
  });
});

describe("PATCH/DELETE /api/v1/notebooks/:id", () => {
  it("updates, 404s a missing notebook, deletes", async () => {
    fake = tableFake({ notebooks: [nb(1), nb(2, { parent_id: id(1) })] }, { userId: U });
    const res = await notebookRoute.PATCH(req("PATCH", `/notebooks/${id(2)}`, { parentId: null, name: "Top", sortIndex: 7 }), params(id(2)));
    expect(res.status).toBe(200);
    expect((await res.json()).notebook).toMatchObject({ parentId: null, name: "Top", sortIndex: 7 });
    expect((await notebookRoute.PATCH(req("PATCH", `/notebooks/${id(9)}`, { name: "x" }), params(id(9)))).status).toBe(404);
    expect((await notebookRoute.PATCH(req("PATCH", `/notebooks/${id(1)}`, {}), params(id(1)))).status).toBe(400);
    expect((await notebookRoute.PATCH(req("PATCH", "/notebooks/nope", { name: "x" }), params("nope"))).status).toBe(400);
    expect((await notebookRoute.DELETE(req("DELETE", `/notebooks/${id(1)}`), params(id(1)))).status).toBe(200);
    expect(fake.rows("notebooks").map((r) => r.id)).toEqual([id(2)]);
  });
});

describe("PATCH /api/v1/notes/:id/fields notebookId", () => {
  it("moves a note between notebooks and out; a foreign notebook is a 404", async () => {
    fake = tableFake({ notebooks: [nb(1), nb(2, { owner: "other" })], notes: [{ id: NOTE, author: U, notebook_id: null }] }, { userId: U });
    expect((await fieldsRoute.PATCH(req("PATCH", `/notes/${NOTE}/fields`, { notebookId: id(1) }), params(NOTE))).status).toBe(200);
    expect(fake.rows("notes")[0].notebook_id).toBe(id(1));
    expect((await fieldsRoute.PATCH(req("PATCH", `/notes/${NOTE}/fields`, { notebookId: id(2) }), params(NOTE))).status).toBe(404);
    expect((await fieldsRoute.PATCH(req("PATCH", `/notes/${NOTE}/fields`, { notebookId: "x" }), params(NOTE))).status).toBe(400);
    expect((await fieldsRoute.PATCH(req("PATCH", `/notes/${NOTE}/fields`, { notebookId: null }), params(NOTE))).status).toBe(200);
    expect(fake.rows("notes")[0].notebook_id).toBeNull();
  });
});

describe("/api/v1/notes/:id/versions", () => {
  const ver = (i: number) => ({ id: `v${i}`, note_id: NOTE, author: U, title: `t${i}`, content: `c${i}`, content_format: "html", reason: "autosave", created_at: `2026-01-0${i}T00:00:00.000Z` });

  it("GET maps to camelCase, newest first; a Draft range is ignored", async () => {
    fake = tableFake({ note_versions: [ver(1), ver(2)] }, { userId: U });
    const res = await versionsRoute.GET(req("GET", `/notes/${NOTE}/versions?from=2026-01-02T00:00:00.000Z`), params(NOTE));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      canFilter: false,
      versions: [
        { id: "v2", title: "t2", content: "c2", contentFormat: "html", createdAt: Date.parse("2026-01-02T00:00:00.000Z") },
        { id: "v1", title: "t1", content: "c1", contentFormat: "html", createdAt: Date.parse("2026-01-01T00:00:00.000Z") },
      ],
    });
  });

  it("GET applies the range for Scribe; a bad date is a 400; a db error a 500", async () => {
    fake = tableFake({ note_versions: [ver(1), ver(2)], subscriptions: [{ user_id: U, tier: "scribe", status: "active" }] }, { userId: U });
    const res = await versionsRoute.GET(req("GET", `/notes/${NOTE}/versions?from=2026-01-02T00:00:00.000Z`), params(NOTE));
    const body = await res.json();
    expect(body.canFilter).toBe(true);
    expect(body.versions.map((v: { id: string }) => v.id)).toEqual(["v2"]);
    expect((await versionsRoute.GET(req("GET", `/notes/${NOTE}/versions?to=nope`), params(NOTE))).status).toBe(400);
    fake.fail("note_versions", "select");
    expect((await versionsRoute.GET(req("GET", `/notes/${NOTE}/versions`), params(NOTE))).status).toBe(500);
  });

  it("POST saves a snapshot; only autosave/safety reasons", async () => {
    fake = tableFake({ note_versions: [] }, { userId: U });
    const ok = await versionsRoute.POST(req("POST", `/notes/${NOTE}/versions`, { title: "T", content: "C", noteVersion: 3 }), params(NOTE));
    expect(ok.status).toBe(200);
    expect(fake.rows("note_versions")[0]).toMatchObject({ note_id: NOTE, author: U, title: "T", content: "C", content_format: "markdown", reason: "autosave", note_version: 3 });
    expect((await versionsRoute.POST(req("POST", `/notes/${NOTE}/versions`, { title: "T", content: "C", reason: "conflict" }), params(NOTE))).status).toBe(400);
    expect((await versionsRoute.POST(req("POST", `/notes/${NOTE}/versions`, { title: "T" }), params(NOTE))).status).toBe(400);
    fake.fail("note_versions", "insert");
    expect((await versionsRoute.POST(req("POST", `/notes/${NOTE}/versions`, { title: "T", content: "C" }), params(NOTE))).status).toBe(500);
  });
});

describe("GET /api/v1/notes/trash", () => {
  it("hides notes past the window and returns retentionDays and recoverableUntil", async () => {
    const now = Date.now();
    const note = (n: string, ageDays: number) => ({ id: n, author: U, title: n, content: "", deleted_at: new Date(now - ageDays * DAY).toISOString(), updated_at: new Date(now).toISOString(), created_at: new Date(now).toISOString() });
    fake = tableFake({ notes: [note("recent", 1), note("old", 40), { ...note("live", 0), deleted_at: null }] }, { userId: U });
    const res = await trashRoute.GET(req("GET", "/notes/trash"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.retentionDays).toBe(30);
    expect(body.graceAnchor).toBeNull();
    expect(body.notes.map((n: { id: string }) => n.id)).toEqual(["recent"]);
    expect(body.notes[0].recoverableUntil).toBe(body.notes[0].deletedAt + 30 * DAY);
  });
});

describe("GET /api/v1/me/plan", () => {
  it("returns tier, limits, retention, features and the notebook count", async () => {
    fake = tableFake({ notebooks: [nb(1), nb(2)] }, { userId: U });
    const res = await planRoute.GET(req("GET", "/me/plan"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      tier: "draft",
      limits: PLANS.draft.limits,
      retention: { ...PLANS.draft.retention, retentionDays: 30, scribeRetentionPref: 60, graceAnchor: null },
      features: PLANS.draft.features,
      notebookCount: 2,
    });
  });
});
