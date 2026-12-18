import { describe, expect, it } from "vitest";
import { createApiClient, isRetryable, planLimitOf, type Fetch } from "./index";

function client(respond: (url: string, init: any) => { status: number; body?: unknown } | Error) {
  const calls: { url: string; init: any }[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init });
    const r = respond(url, init);
    if (r instanceof Error) throw r;
    return { status: r.status, json: async () => r.body };
  };
  const api = createApiClient({
    baseUrl: "https://x.test",
    fetch,
    accessToken: async () => "tok",
  });
  return { api, calls };
}

describe("api client", () => {
  it("sends the bearer token and JSON body", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true, version: 4 } }));
    const r = await api.notes.save("n1", { content: "hi", baseVersion: 3 });
    expect(r).toEqual({ ok: true, status: 200, success: true, version: 4 });
    expect(calls[0].url).toBe("https://x.test/api/v1/notes/n1");
    expect(calls[0].init.method).toBe("PATCH");
    expect(calls[0].init.headers.Authorization).toBe("Bearer tok");
    expect(JSON.parse(calls[0].init.body)).toEqual({ content: "hi", baseVersion: 3 });
  });

  it("a conflict comes back as a 409 with the body", async () => {
    const current = { id: "n1", version: 9 };
    const { api } = client(() => ({ status: 409, body: { success: false, conflict: true, current } }));
    const r = await api.notes.save("n1", { content: "x", baseVersion: 3 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(409);
      expect(r.body?.current).toEqual(current);
    }
  });

  it("network errors are status 0 and retryable; 4xx are not", async () => {
    const { api } = client(() => new Error("offline"));
    const r = await api.notes.list();
    expect(r).toMatchObject({ ok: false, status: 0 });
    expect(isRetryable(r)).toBe(true);
    expect(isRetryable({ ok: false, status: 400 })).toBe(false);
    expect(isRetryable({ ok: false, status: 503 })).toBe(true);
    expect(isRetryable({ ok: false, status: 429 })).toBe(true);
  });

  it("a server without /api/v1 (HTML 404) is api_unavailable and retryable, not 'note gone'", async () => {
    const fetch: Fetch = async () => ({ status: 404, json: async () => { throw new SyntaxError("Unexpected token <"); } });
    const api = createApiClient({ baseUrl: "https://x.test", fetch, accessToken: async () => "t" });
    const r = await api.notes.save("n1", { content: "x" });
    expect(r).toMatchObject({ ok: false, status: 503, error: "api_unavailable" });
    expect(isRetryable(r)).toBe(true);
  });

  it("our own JSON 404 (note not found) stays a 404", async () => {
    const { api } = client(() => ({ status: 404, body: { success: false, error: "not_found" } }));
    expect(await api.notes.save("n1", { content: "x" })).toMatchObject({ ok: false, status: 404, error: "not_found" });
  });

  it("no token: refuses locally with 401", async () => {
    const fetch: Fetch = async () => {
      throw new Error("should not be called");
    };
    const api = createApiClient({ baseUrl: "", fetch, accessToken: async () => null });
    expect(await api.notes.list()).toMatchObject({ ok: false, status: 401 });
  });
});

describe("api client: config", () => {
  it("works signed out, with no Authorization header (a public route)", async () => {
    const calls: any[] = [];
    const api = createApiClient({
      baseUrl: "https://x.test",
      fetch: async (url, init) => (calls.push({ url, init }), { status: 200, json: async () => ({ success: true, speakNote: true }) }),
      accessToken: async () => null,
    });
    expect(await api.config()).toMatchObject({ ok: true, speakNote: true });
    expect(calls[0].url).toBe("https://x.test/api/v1/config");
    expect(calls[0].init.headers.Authorization).toBeUndefined();
  });
});

describe("api client: roadmap", () => {
  it("votes: GET /roadmap/votes", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true, itemIds: ["a", "b"] } }));
    expect(await api.roadmap.votes()).toEqual({ ok: true, status: 200, success: true, itemIds: ["a", "b"] });
    expect(calls[0].url).toBe("https://x.test/api/v1/roadmap/votes");
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.headers.Authorization).toBe("Bearer tok");
  });

  it("vote: POST /roadmap/:id/vote returns the server's {voted, count}", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true, voted: true, count: 7 } }));
    expect(await api.roadmap.vote("a/b")).toMatchObject({ ok: true, voted: true, count: 7 });
    expect(calls[0].url).toBe("https://x.test/api/v1/roadmap/a%2Fb/vote");
    expect(calls[0].init.method).toBe("POST");
  });

  it("vote on a hidden item is our JSON 404, not api_unavailable", async () => {
    const { api } = client(() => ({ status: 404, body: { success: false, error: "not_found" } }));
    expect(await api.roadmap.vote("x")).toMatchObject({ ok: false, status: 404, error: "not_found" });
  });

  it("suggest: POST /roadmap/suggestions with the body; a 400 carries the message", async () => {
    const { api, calls } = client(() => ({ status: 400, body: { success: false, error: "Give your suggestion a title." } }));
    const r = await api.roadmap.suggest({ title: "", body: "", category: "fix" });
    expect(r).toMatchObject({ ok: false, status: 400, error: "Give your suggestion a title." });
    expect(calls[0].url).toBe("https://x.test/api/v1/roadmap/suggestions");
    expect(JSON.parse(calls[0].init.body)).toEqual({ title: "", body: "", category: "fix" });
  });
});

describe("milestone (d): notebooks, versions, trash, plan", () => {
  it("notebooks.create/update/remove hit the right routes", async () => {
    const notebook = { id: "nb1", name: "Ideas" };
    const { api, calls } = client(() => ({ status: 200, body: { success: true, notebook } }));
    expect(await api.notebooks.create({ name: "Ideas", colour: "blue" })).toEqual({ ok: true, status: 200, success: true, notebook });
    await api.notebooks.update("nb1", { parentId: null, sortIndex: 2 });
    await api.notebooks.remove("nb1");
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ["POST", "https://x.test/api/v1/notebooks"],
      ["PATCH", "https://x.test/api/v1/notebooks/nb1"],
      ["DELETE", "https://x.test/api/v1/notebooks/nb1"],
    ]);
    expect(JSON.parse(calls[1].init.body)).toEqual({ parentId: null, sortIndex: 2 });
  });

  it("the notebook cap comes back as a 403 planLimitOf can read", async () => {
    const { api } = client(() => ({ status: 403, body: { success: false, error: "You've reached the maximum of 10 notebooks.", limit: "notebooks", max: 10 } }));
    const r = await api.notebooks.create({ name: "x" });
    expect(r).toMatchObject({ ok: false, status: 403, error: "You've reached the maximum of 10 notebooks." });
    expect(planLimitOf(r)).toEqual({ limit: "notebooks", max: 10 });
    expect(isRetryable(r)).toBe(false);
    expect(planLimitOf({ ok: false, status: 400, body: {} })).toBeNull();
  });

  it("notes.fields sends notebookId (null moves it out)", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true } }));
    await api.notes.fields("n1", { notebookId: null });
    expect(JSON.parse(calls[0].init.body)).toEqual({ notebookId: null });
  });

  it("notes.versions passes the range as a query; saveVersion posts", async () => {
    const versions = [{ id: "v1", title: "t", content: "c", contentFormat: "markdown", createdAt: 1 }];
    const { api, calls } = client(() => ({ status: 200, body: { success: true, versions, canFilter: true } }));
    expect(await api.notes.versions("n1", { from: "2026-01-01T00:00:00Z" })).toMatchObject({ ok: true, versions, canFilter: true });
    await api.notes.versions("n1");
    await api.notes.saveVersion("n1", { title: "t", content: "c", reason: "safety" });
    expect(calls[0].url).toBe("https://x.test/api/v1/notes/n1/versions?from=2026-01-01T00%3A00%3A00Z");
    expect(calls[1].url).toBe("https://x.test/api/v1/notes/n1/versions");
    expect(calls[2].init.method).toBe("POST");
    expect(JSON.parse(calls[2].init.body)).toEqual({ title: "t", content: "c", reason: "safety" });
  });

  it("listTrash and me.plan return the server's shapes", async () => {
    const { api, calls } = client((url) =>
      url.endsWith("/notes/trash")
        ? { status: 200, body: { success: true, notes: [], retentionDays: 30, graceAnchor: null } }
        : { status: 200, body: { success: true, tier: "draft", notebookCount: 3 } },
    );
    expect(await api.notes.listTrash()).toMatchObject({ ok: true, retentionDays: 30, graceAnchor: null, notes: [] });
    expect(await api.me.plan()).toMatchObject({ ok: true, tier: "draft", notebookCount: 3 });
    expect(calls[1].url).toBe("https://x.test/api/v1/me/plan");
  });

  it("link settings, recipient pin/hide/order and chat hit the routes the server serves", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true } }));
    await api.sharing.setLink("n1", { linkPermission: "view", isAnonymous: false, expiresAt: null });
    await api.shared.setPrefs("abc123XY", { source: "granted", pinned: true });
    await api.shared.order("saved", ["abc123XY"]);
    await api.chat.list("n1");
    await api.chat.unread("n1");
    await api.chat.send("n1", "hi", { relStart: "a", relEnd: "b", quote: "q" });
    await api.chat.mediaUpload("n1", { kind: "image", mime: "image/webp", size: 5 });
    await api.chat.sendMedia("n1", { key: "k", kind: "image", mime: "image/webp", size: 5, body: null });
    await api.chat.markRead("n1");
    await api.chat.edit("m1", "fixed");
    await api.chat.remove("m1");
    await api.chat.mediaUrl("m1");
    expect(calls.map((c) => `${c.init.method} ${c.url.replace("https://x.test/api/v1", "")}`)).toEqual([
      "PUT /notes/n1/share/link",
      "PATCH /shared/abc123XY/prefs",
      "PUT /shared/order",
      "GET /notes/n1/chat",
      "GET /notes/n1/chat?unread=1",
      "POST /notes/n1/chat",
      "POST /notes/n1/chat/media",
      "POST /notes/n1/chat",
      "POST /notes/n1/chat/read",
      "PATCH /chat/m1",
      "DELETE /chat/m1",
      "GET /chat/m1/media",
    ]);
    // No password field: the server keeps the link's current one.
    expect(JSON.parse(calls[0].init.body)).toEqual({ linkPermission: "view", isAnonymous: false, expiresAt: null });
    expect(JSON.parse(calls[5].init.body)).toEqual({ body: "hi", anchor: { relStart: "a", relEnd: "b", quote: "q" } });
  });

  it("billing status and sync (milestone f)", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true, tier: "scribe", owner: "play_store", canPurchase: false } }));
    expect(await api.billing.status("android")).toMatchObject({ ok: true, owner: "play_store", canPurchase: false });
    await api.billing.sync("ios");
    expect(calls.map((c) => `${c.init.method} ${c.url.replace("https://x.test/api/v1", "")}`)).toEqual([
      "GET /billing/status?platform=android",
      "POST /billing/sync",
    ]);
    expect(JSON.parse(calls[1].init.body)).toEqual({ platform: "ios" });
  });
});
