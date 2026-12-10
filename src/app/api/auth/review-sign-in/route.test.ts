import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const generateLink = vi.fn(async (_a: unknown) => ({ data: { properties: { hashed_token: "hash-1" } }, error: null }));
const anonVerifyOtp = vi.fn(async (_a: unknown) => ({
  data: { session: { access_token: "at-1", refresh_token: "rt-1" } as null | { access_token: string; refresh_token: string } },
  error: null as null | { message: string },
}));
const checkRateLimit = vi.fn(async (..._a: unknown[]) => ({ allowed: true, remaining: 1, resetAt: 0 }));

vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...a) }));
vi.mock("@/utils/supabase/server", () => ({ createServiceRoleClient: () => ({ auth: { admin: { generateLink } } }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { verifyOtp: anonVerifyOtp } }) }));

import { POST } from "./route";

const CODE = "app-review-code-2026";
const req = (body: unknown, ip = "198.51.100.4") =>
  new Request("http://localhost/api/auth/review-sign-in", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.stubEnv("REVIEW_LOGIN_EMAILS", "appreview@justnoted.app,playreview@justnoted.app");
  vi.stubEnv("REVIEW_LOGIN_CODE", CODE);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://supabase.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  generateLink.mockClear();
  anonVerifyOtp.mockClear();
  checkRateLimit.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/auth/review-sign-in (the app)", () => {
  it("returns a normal session for a reviewer address with the code", async () => {
    const res = await POST(req({ email: "PlayReview@justnoted.app", code: CODE }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: "at-1", refresh_token: "rt-1" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email: "playreview@justnoted.app" });
    expect(anonVerifyOtp).toHaveBeenCalledWith({ token_hash: "hash-1", type: "magiclink" });
  });

  it("answers a wrong code, another address and a disabled feature the same way", async () => {
    const wrong = await POST(req({ email: "appreview@justnoted.app", code: "nope-nope-nope" }));
    const other = await POST(req({ email: "someone@example.com", code: CODE }));
    vi.stubEnv("REVIEW_LOGIN_EMAILS", "");
    const off = await POST(req({ email: "appreview@justnoted.app", code: CODE }));
    const bodies = await Promise.all([wrong, other, off].map((r) => r.json()));
    expect([wrong.status, other.status, off.status]).toEqual([400, 400, 400]);
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it("is rate limited per IP (429)", async () => {
    checkRateLimit.mockImplementationOnce(async () => ({ allowed: false, remaining: 0, resetAt: 0 }));
    const res = await POST(req({ email: "appreview@justnoted.app", code: CODE }));
    expect(res.status).toBe(429);
    expect(checkRateLimit.mock.calls[0][0]).toBe("198.51.100.4");
  });

  it("rejects a malformed body", async () => {
    expect((await POST(req("{not json"))).status).toBe(400);
  });

  it("500s if the minted link can't be verified", async () => {
    anonVerifyOtp.mockResolvedValueOnce({ data: { session: null }, error: { message: "bad" } });
    expect((await POST(req({ email: "appreview@justnoted.app", code: CODE }))).status).toBe(500);
  });
});
