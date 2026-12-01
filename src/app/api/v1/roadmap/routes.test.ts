import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRoadmapDb } from "@/lib/roadmap-fake.testutil";

const state = vi.hoisted(() => ({ db: null as any, rateAllowed: true }));

vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/supabase/server", () => ({ createServiceRoleClient: () => state.db.client }));
vi.mock("@/utils/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: state.rateAllowed, remaining: 1, resetAt: 0 })),
}));
// Bearer auth: "Bearer good" is user u1, anything else is rejected.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) =>
        token === "good" ? { data: { user: { id: "u1" } }, error: null } : { data: { user: null }, error: { message: "bad" } },
    },
  }),
}));

import { GET as getVotes } from "./votes/route";
import { POST as vote } from "./[id]/vote/route";
import { POST as suggest } from "./suggestions/route";

const A = "3f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f60";
const HIDDEN = "3f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f61";

function req(path: string, init: { method?: string; body?: unknown; token?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" };
  if (init.token !== null) headers.authorization = `Bearer ${init.token ?? "good"}`;
  return new Request(`http://localhost/api/v1/roadmap${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body),
  });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  state.rateAllowed = true;
  state.db = fakeRoadmapDb({
    roadmap_items: [
      { id: A, title: "A", body: "", status: "planned", category: "feature", vote_count: 0, sort_order: 0, is_public: true },
      { id: HIDDEN, title: "H", body: "", status: "under_review", category: "fix", vote_count: 0, sort_order: 1, is_public: false },
    ],
  });
});

describe("/api/v1/roadmap", () => {
  it("needs a valid bearer token", async () => {
    expect((await getVotes(req("/votes", { token: null }))).status).toBe(401);
    expect((await getVotes(req("/votes", { token: "bad" }))).status).toBe(401);
    expect((await vote(req(`/${A}/vote`, { method: "POST", token: null }), params(A))).status).toBe(401);
    expect((await suggest(req("/suggestions", { method: "POST", token: null, body: {} }))).status).toBe(401);
  });

  it("is rate-limited", async () => {
    state.rateAllowed = false;
    expect((await getVotes(req("/votes"))).status).toBe(429);
  });

  it("vote toggles and returns the server's {voted, count}; votes lists it", async () => {
    let r = await vote(req(`/${A}/vote`, { method: "POST" }), params(A));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ success: true, voted: true, count: 1 });
    expect(state.db.rows("roadmap_votes")[0]).toMatchObject({ item_id: A, user_id: "u1", voter_key: null, ip: "9.9.9.9" });
    r = await getVotes(req("/votes"));
    expect(await r.json()).toEqual({ success: true, itemIds: [A] });
    r = await vote(req(`/${A}/vote`, { method: "POST" }), params(A));
    expect(await r.json()).toEqual({ success: true, voted: false, count: 0 });
  });

  it("vote: bad id is 400, hidden or missing item is 404", async () => {
    expect((await vote(req("/x/vote", { method: "POST" }), params("x"))).status).toBe(400);
    expect((await vote(req(`/${HIDDEN}/vote`, { method: "POST" }), params(HIDDEN))).status).toBe(404);
    expect(state.db.rows("roadmap_votes")).toHaveLength(0);
  });

  it("suggestion: saved hidden as under_review for the caller", async () => {
    const r = await suggest(req("/suggestions", { method: "POST", body: { title: " Dark mode ", body: "please", category: "feature" } }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ success: true });
    expect(state.db.rows("roadmap_items").at(-1)).toMatchObject({
      title: "Dark mode",
      body: "please",
      category: "feature",
      status: "under_review",
      is_public: false,
      created_by: "u1",
    });
  });

  it("suggestion: invalid input is 400 with the message", async () => {
    let r = await suggest(req("/suggestions", { method: "POST", body: { title: "", category: "feature" } }));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ success: false, error: "Give your suggestion a title." });
    r = await suggest(req("/suggestions", { method: "POST", body: { title: "x", category: "idea" } }));
    expect(r.status).toBe(400);
    r = await suggest(req("/suggestions", { method: "POST", body: "not json" }));
    expect(r.status).toBe(400);
  });
});
