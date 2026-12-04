// The app's account deletion endpoint runs the web's own actions as the bearer user.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableFake } from "@/lib/table-fake.testutil";

const U = "3f1c2b9a-1111-4222-8333-444455556666";
let auth: ReturnType<typeof tableFake>;
const actions = vi.hoisted(() => ({
  getAccountDeletionState: vi.fn(),
  requestAccountDeletion: vi.fn(),
  cancelAccountDeletion: vi.fn(),
}));
vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 1, resetAt: 0 }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => auth.client }));
vi.mock("@/utils/supabase/server", () => ({ runAsBearer: (_: unknown, fn: () => unknown) => fn() }));
vi.mock("@/app/actions/accountActions", () => actions);

import * as route from "./route";

const req = (method: string, body?: unknown, token: string | null = "tok") =>
  new Request("https://x.test/api/v1/me/deletion", {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://sb.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  auth = tableFake({}, { userId: U });
  Object.values(actions).forEach((f) => f.mockReset());
});

describe("/api/v1/me/deletion", () => {
  it("401 without a token", async () => {
    expect((await route.GET(req("GET", undefined, null))).status).toBe(401);
    expect(actions.getAccountDeletionState).not.toHaveBeenCalled();
  });

  it("GET reports a pending deletion", async () => {
    actions.getAccountDeletionState.mockResolvedValue({ pending: true, purgeAt: "2027-01-04T00:00:00Z" });
    const body = await (await route.GET(req("GET"))).json();
    expect(body).toEqual({ success: true, pending: true, purgeAt: "2027-01-04T00:00:00Z" });
  });

  it("POST schedules it with the typed email", async () => {
    actions.requestAccountDeletion.mockResolvedValue({ success: true, purgeAt: "2027-01-04T00:00:00Z" });
    const res = await route.POST(req("POST", { confirm: "me@x.test" }));
    expect(res.status).toBe(200);
    expect(actions.requestAccountDeletion).toHaveBeenCalledWith("me@x.test");
  });

  it("POST with the wrong email is a 400 with the web's message", async () => {
    actions.requestAccountDeletion.mockResolvedValue({ success: false, error: "Type your account email exactly to confirm." });
    const res = await route.POST(req("POST", { confirm: "nope" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/email/);
  });

  it("DELETE restores the account", async () => {
    actions.cancelAccountDeletion.mockResolvedValue({ success: true });
    expect((await route.DELETE(req("DELETE"))).status).toBe(200);
  });
});
