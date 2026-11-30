import { describe, expect, it } from "vitest";
import { createApiClient, isRetryable, type Fetch } from "./index";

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
    guest: async () => ({ guestId: "g-id", secret: "s".repeat(43) }),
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

  it("sends guest credentials in headers, never the URL", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true, notes: [] } }));
    await api.guest.list();
    expect(calls[0].url).toBe("https://x.test/api/v1/guest/notes");
    expect(calls[0].init.headers["x-guest-id"]).toBe("g-id");
    expect(calls[0].init.headers["x-guest-secret"]).toHaveLength(43);
    expect(calls[0].init.headers.Authorization).toBeUndefined();
  });

  it("move-to-account sends both", async () => {
    const { api, calls } = client(() => ({ status: 200, body: { success: true, moved: ["a"], failed: [] } }));
    await api.guest.moveToAccount(["a"]);
    expect(calls[0].init.headers.Authorization).toBe("Bearer tok");
    expect(calls[0].init.headers["x-guest-id"]).toBe("g-id");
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
    const api = createApiClient({ baseUrl: "https://x.test", fetch, accessToken: async () => "t", guest: async () => ({ guestId: "", secret: "" }) });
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
    const api = createApiClient({ baseUrl: "", fetch, accessToken: async () => null, guest: async () => ({ guestId: "", secret: "" }) });
    expect(await api.notes.list()).toMatchObject({ ok: false, status: 401 });
  });
});
