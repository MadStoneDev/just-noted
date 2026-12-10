import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Store reviewer sign-in through the web's server actions: a reviewer address
// gets no email and signs in with the review code; every other address goes
// through GoTrue's emailed code exactly as before.

const signInWithOtp = vi.fn(async (_args: unknown) => ({ error: null as null | { message: string } }));
const verifyOtp = vi.fn(async (_args: unknown) => ({ error: null as null | { message: string } }));
const generateLink = vi.fn(async (_args: unknown) => ({ data: { properties: { hashed_token: "hash-xyz" } }, error: null }));
const checkRateLimit = vi.fn(async (..._args: unknown[]) => ({ allowed: true, remaining: 1, resetAt: 0 }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }) }));
vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...a) }));
vi.mock("@/utils/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithOtp, verifyOtp } }),
  createServiceRoleClient: () => ({ auth: { admin: { generateLink } } }),
}));

import { handleAuth, verifyOtp as verifyOtpAction, verifyReviewCode } from "./actions";

const CODE = "store-review-2026-ok";
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

beforeEach(() => {
  vi.stubEnv("REVIEW_LOGIN_EMAILS", "appreview@justnoted.app");
  vi.stubEnv("REVIEW_LOGIN_CODE", CODE);
  signInWithOtp.mockClear();
  verifyOtp.mockClear();
  generateLink.mockClear();
  checkRateLimit.mockClear();
  checkRateLimit.mockImplementation(async () => ({ allowed: true, remaining: 1, resetAt: 0 }));
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("handleAuth (send code)", () => {
  it("a non-review address still gets a real emailed code from GoTrue", async () => {
    const r = await handleAuth(fd({ email: "person@example.com", captchaToken: "cap" }));
    expect(r).toEqual({ error: null, success: true });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp.mock.calls[0][0]).toMatchObject({ email: "person@example.com", options: { shouldCreateUser: true, captchaToken: "cap" } });
  });

  it("a reviewer address (any case) sends no email and answers like a sent code", async () => {
    const r = await handleAuth(fd({ email: "AppReview@JustNoted.app" }));
    expect(r).toEqual({ error: null, success: true });
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(checkRateLimit).toHaveBeenCalledWith("203.0.113.7", "review-login-send-ip", 30, 300_000, { failClosed: true });
  });

  it("a reviewer address over the send budget is told to wait", async () => {
    checkRateLimit.mockImplementation(async () => ({ allowed: false, remaining: 0, resetAt: 0 }));
    const r = await handleAuth(fd({ email: "appreview@justnoted.app" }));
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Too many attempts/);
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it.each([
    ["REVIEW_LOGIN_EMAILS empty", "", CODE],
    ["REVIEW_LOGIN_CODE empty", "appreview@justnoted.app", ""],
    ["code too short", "appreview@justnoted.app", "abc123"],
  ])("with %s the reviewer address gets a real emailed code", async (_l, emails, code) => {
    vi.stubEnv("REVIEW_LOGIN_EMAILS", emails);
    vi.stubEnv("REVIEW_LOGIN_CODE", code);
    await handleAuth(fd({ email: "appreview@justnoted.app" }));
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
  });
});

describe("verifyReviewCode", () => {
  it("signs the reviewer in: mints a token hash and verifies it on the cookie client", async () => {
    const r = await verifyReviewCode(fd({ email: "appreview@justnoted.app", code: CODE }));
    expect(r).toEqual({ error: null, success: true, redirectTo: "/" });
    expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email: "appreview@justnoted.app" });
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "hash-xyz", type: "magiclink" });
    expect(checkRateLimit).toHaveBeenCalledWith("203.0.113.7", "review-login-verify-ip", 30, 300_000, { failClosed: true });
  });

  it("logs the reviewer sign-in with address and time, never the code", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await verifyReviewCode(fd({ email: "appreview@justnoted.app", code: CODE }));
    expect(info).toHaveBeenCalledWith("[auth] reviewer sign-in", expect.objectContaining({ email: "appreview@justnoted.app", at: expect.any(String) }));
    expect(JSON.stringify(info.mock.calls)).not.toContain(CODE);
  });

  it("a wrong code creates no session", async () => {
    const r = await verifyReviewCode(fd({ email: "appreview@justnoted.app", code: "store-review-2026-no" }));
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/isn't right/);
    expect(generateLink).not.toHaveBeenCalled();
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("the review code does nothing for any other address", async () => {
    const r = await verifyReviewCode(fd({ email: "person@example.com", code: CODE }));
    expect(r.success).toBe(false);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it("does nothing when the feature is off", async () => {
    vi.stubEnv("REVIEW_LOGIN_CODE", "");
    const r = await verifyReviewCode(fd({ email: "appreview@justnoted.app", code: CODE }));
    expect(r.success).toBe(false);
    expect(generateLink).not.toHaveBeenCalled();
  });
});

describe("verifyOtp (emailed code) is unchanged", () => {
  it("passes the emailed code to GoTrue", async () => {
    const r = await verifyOtpAction(fd({ email: "person@example.com", otp: "123456" }));
    expect(r.success).toBe(true);
    expect(verifyOtp).toHaveBeenCalledWith({ email: "person@example.com", token: "123456", type: "email" });
  });
});
