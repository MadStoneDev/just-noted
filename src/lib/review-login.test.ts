import { describe, it, expect, vi } from "vitest";
import {
  codeMatches,
  INVALID_CODE_MESSAGE,
  isReviewEmail,
  REVIEW_LIMITS,
  reviewLoginConfig,
  reviewSendAllowed,
  reviewSignIn,
  TOO_MANY_MESSAGE,
  type RateLimitFn,
} from "./review-login";
import { timingSafeEqual } from "node:crypto";

vi.mock("node:crypto", async (orig) => {
  const real = await orig<typeof import("node:crypto")>();
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) };
});

const CODE = "Rv-2026-abcdefgh"; // 16 characters
const ON = { REVIEW_LOGIN_EMAILS: " Reviewer@JustNoted.app , play-review@justnoted.app ", REVIEW_LOGIN_CODE: CODE };

function counterLimiter(limits: Record<string, number> = {}) {
  const counts = new Map<string, number>();
  const calls: { key: string; feature: string; limit: number; windowMs: number; failClosed: boolean }[] = [];
  const fn: RateLimitFn = async (key, feature, limit, windowMs, options) => {
    calls.push({ key, feature, limit, windowMs, failClosed: options.failClosed });
    const k = `${feature}:${key}`;
    const n = (counts.get(k) ?? 0) + 1;
    counts.set(k, n);
    return { allowed: n <= (limits[feature] ?? limit) };
  };
  return { fn, calls };
}

function deps(env: Record<string, string | undefined> = ON, limiter = counterLimiter()) {
  const log = vi.fn();
  const mintTokenHash = vi.fn(async () => "token-hash-1");
  return { limiter, log, mintTokenHash, d: { rateLimit: limiter.fn, mintTokenHash, log, env, now: () => new Date("2026-12-10T01:02:03.000Z") } };
}

describe("reviewLoginConfig", () => {
  it("parses addresses (trimmed, lower-cased) and the code", () => {
    const cfg = reviewLoginConfig(ON)!;
    expect([...cfg.emails]).toEqual(["reviewer@justnoted.app", "play-review@justnoted.app"]);
    expect(cfg.code).toBe(CODE);
  });

  it.each([
    ["both unset", {}],
    ["emails empty", { REVIEW_LOGIN_EMAILS: "", REVIEW_LOGIN_CODE: CODE }],
    ["emails whitespace", { REVIEW_LOGIN_EMAILS: "  ,  ", REVIEW_LOGIN_CODE: CODE }],
    ["code empty", { REVIEW_LOGIN_EMAILS: "a@b.co", REVIEW_LOGIN_CODE: "" }],
    ["code 11 characters", { REVIEW_LOGIN_EMAILS: "a@b.co", REVIEW_LOGIN_CODE: "12345678901" }],
    ["no valid address", { REVIEW_LOGIN_EMAILS: "not-an-email", REVIEW_LOGIN_CODE: CODE }],
  ])("is off when %s", (_l, env) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(reviewLoginConfig(env)).toBeNull();
  });

  it("is on at exactly 12 characters", () => {
    expect(reviewLoginConfig({ REVIEW_LOGIN_EMAILS: "a@b.co", REVIEW_LOGIN_CODE: "123456789012" })).not.toBeNull();
  });
});

describe("isReviewEmail", () => {
  it("matches the exact address, any case and surrounding spaces", () => {
    expect(isReviewEmail("reviewer@justnoted.app", ON)).toBe(true);
    expect(isReviewEmail("  REVIEWER@justnoted.APP ", ON)).toBe(true);
  });

  it.each(["reviewer@justnoted.app.evil.com", "xreviewer@justnoted.app", "reviewer+1@justnoted.app", "reviewer@justnoted", "", null])(
    "does not match %s",
    (e) => expect(isReviewEmail(e as string | null, ON)).toBe(false),
  );

  it("matches nothing when the feature is off", () => {
    expect(isReviewEmail("reviewer@justnoted.app", { REVIEW_LOGIN_EMAILS: "reviewer@justnoted.app", REVIEW_LOGIN_CODE: "" })).toBe(false);
  });
});

describe("codeMatches", () => {
  it("accepts only the exact code", () => {
    expect(codeMatches(CODE, CODE)).toBe(true);
    expect(codeMatches(CODE.toLowerCase(), CODE)).toBe(false);
    expect(codeMatches(CODE + "x", CODE)).toBe(false);
    expect(codeMatches(CODE.slice(0, -1), CODE)).toBe(false);
    expect(codeMatches("", CODE)).toBe(false);
  });

  it("compares with crypto.timingSafeEqual on equal-length digests, whatever the input length", () => {
    const spy = vi.mocked(timingSafeEqual);
    spy.mockClear();
    expect(codeMatches("short", CODE)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    const [a, b] = spy.mock.calls[0] as [Buffer, Buffer];
    expect(a.length).toBe(32);
    expect(b.length).toBe(32);
  });
});

describe("reviewSignIn", () => {
  it("signs a reviewer in with the code and logs address + time, never the code", async () => {
    const { d, log, mintTokenHash } = deps();
    const r = await reviewSignIn({ email: " Reviewer@JustNoted.app", code: CODE, ip: "1.2.3.4" }, d);
    expect(r).toEqual({ ok: true, tokenHash: "token-hash-1", email: "reviewer@justnoted.app" });
    expect(mintTokenHash).toHaveBeenCalledWith("reviewer@justnoted.app");
    expect(log).toHaveBeenCalledWith("[auth] reviewer sign-in", { email: "reviewer@justnoted.app", at: "2026-12-10T01:02:03.000Z" });
    expect(JSON.stringify(log.mock.calls)).not.toContain(CODE);
  });

  it("rejects a wrong code with the normal wrong-code message, logs no code", async () => {
    const { d, log, mintTokenHash } = deps();
    const r = await reviewSignIn({ email: "reviewer@justnoted.app", code: "Rv-2026-abcdefgX", ip: "1.2.3.4" }, d);
    expect(r).toEqual({ ok: false, status: 400, error: INVALID_CODE_MESSAGE });
    expect(mintTokenHash).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain("abcdefg");
  });

  it("never accepts the code for any other address", async () => {
    const { d, mintTokenHash } = deps();
    for (const email of ["someone@example.com", "reviewer@justnoted.app.evil.com", "reviewer+x@justnoted.app"]) {
      const r = await reviewSignIn({ email, code: CODE, ip: "1.2.3.4" }, d);
      expect(r).toEqual({ ok: false, status: 400, error: INVALID_CODE_MESSAGE });
    }
    expect(mintTokenHash).not.toHaveBeenCalled();
  });

  it.each([
    ["emails empty", { REVIEW_LOGIN_EMAILS: "", REVIEW_LOGIN_CODE: CODE }],
    ["code empty", { REVIEW_LOGIN_EMAILS: "reviewer@justnoted.app", REVIEW_LOGIN_CODE: "" }],
    ["code too short", { REVIEW_LOGIN_EMAILS: "reviewer@justnoted.app", REVIEW_LOGIN_CODE: "shortcode" }],
  ])("is fully off when %s", async (_l, env) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { d, mintTokenHash } = deps(env);
    const r = await reviewSignIn({ email: "reviewer@justnoted.app", code: env.REVIEW_LOGIN_CODE || "x", ip: "1.2.3.4" }, d);
    expect(r.ok).toBe(false);
    expect(mintTokenHash).not.toHaveBeenCalled();
  });

  it("applies the per-IP budget (GoTrue's 30 per 5 minutes), failing closed", async () => {
    const limiter = counterLimiter();
    const { d } = deps(ON, limiter);
    let last;
    for (let i = 0; i < REVIEW_LIMITS.verifyPerIp.limit + 1; i++) {
      last = await reviewSignIn({ email: `p${i}@example.com`, code: "nope", ip: "9.9.9.9" }, d);
    }
    expect(last).toEqual({ ok: false, status: 429, error: TOO_MANY_MESSAGE });
    expect(limiter.calls[0]).toMatchObject({ key: "9.9.9.9", limit: 30, windowMs: 300_000, failClosed: true });
  });

  it("caps wrong codes per address, even from many IPs; the right code is then refused too", async () => {
    const { d, mintTokenHash } = deps();
    for (let i = 0; i < REVIEW_LIMITS.verifyPerEmail.limit; i++) {
      await reviewSignIn({ email: "reviewer@justnoted.app", code: `wrong-${i}-xxxxxxxx`, ip: `10.0.0.${i}` }, d);
    }
    const r = await reviewSignIn({ email: "reviewer@justnoted.app", code: CODE, ip: "10.0.1.1" }, d);
    expect(r).toEqual({ ok: false, status: 429, error: TOO_MANY_MESSAGE });
    expect(mintTokenHash).not.toHaveBeenCalled();
  });

  it("refuses when the rate limiter is down (fail closed)", async () => {
    const d = { ...deps().d, rateLimit: (async () => ({ allowed: false })) as RateLimitFn };
    const r = await reviewSignIn({ email: "reviewer@justnoted.app", code: CODE, ip: "1.1.1.1" }, d);
    expect(r).toMatchObject({ ok: false, status: 429 });
  });

  it("reports a failure when the session can't be minted", async () => {
    const { d } = deps();
    d.mintTokenHash.mockResolvedValueOnce(null as unknown as string);
    const r = await reviewSignIn({ email: "reviewer@justnoted.app", code: CODE, ip: "1.2.3.4" }, d);
    expect(r).toMatchObject({ ok: false, status: 500 });
  });
});

describe("reviewSendAllowed", () => {
  it("uses the per-IP send budget, fail closed", async () => {
    const limiter = counterLimiter();
    for (let i = 0; i < 30; i++) expect(await reviewSendAllowed("5.5.5.5", limiter.fn)).toBe(true);
    expect(await reviewSendAllowed("5.5.5.5", limiter.fn)).toBe(false);
    expect(limiter.calls[0]).toMatchObject({ feature: "review-login-send-ip", limit: 30, windowMs: 300_000, failClosed: true });
  });
});
