// Store reviewer sign-in (App Store / Google Play review).
//
// Store reviewers can't receive an emailed code, so a short list of exact
// addresses (REVIEW_LOGIN_EMAILS, comma-separated) may sign in with one fixed
// code (REVIEW_LOGIN_CODE) instead. Nothing changes for any other address.
//
// - Off unless BOTH env vars are set, at least one address parses, and the
//   code is at least REVIEW_CODE_MIN_LENGTH characters.
// - Exact address match, case-insensitive (after trimming). No wildcards.
// - The code is compared in constant time (SHA-256 of both, timingSafeEqual).
// - Rate limits: the same budgets GoTrue applies to sign-in (per IP, 30 per
//   5 minutes for sending and for verifying, supabase/config.toml
//   [auth.rate_limit]), plus a per-address cap on wrong codes. Fail closed.
// - No email is sent for a reviewer address: the web send step skips GoTrue,
//   and the send-email hook drops sign-in mail to these addresses (the app
//   calls GoTrue directly, captcha and GoTrue's own limits included).
// - A successful sign-in is logged with the address and time, never the code.
//
// The session itself is a normal Supabase session: the admin API mints a
// magic-link token hash (no email is sent) and the caller verifies it, which
// is exactly what the emailed code would have done.

import { createHash, timingSafeEqual } from "node:crypto";

export const REVIEW_CODE_MIN_LENGTH = 12;

type Env = Record<string, string | undefined>;

export interface ReviewLoginConfig {
  emails: ReadonlySet<string>;
  code: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

let warnedShortCode = false;

/** The feature's config, or null when it is off. Read on every call (env can't be cached in tests). */
export function reviewLoginConfig(env: Env = process.env): ReviewLoginConfig | null {
  const rawEmails = env.REVIEW_LOGIN_EMAILS ?? "";
  const code = env.REVIEW_LOGIN_CODE ?? "";
  if (!rawEmails.trim() || !code) return null;
  if (code.length < REVIEW_CODE_MIN_LENGTH) {
    if (!warnedShortCode) {
      warnedShortCode = true;
      console.warn(`[auth] REVIEW_LOGIN_CODE is shorter than ${REVIEW_CODE_MIN_LENGTH} characters: reviewer sign-in is off`);
    }
    return null;
  }
  const emails = new Set(
    rawEmails
      .split(",")
      .map(normalizeEmail)
      .filter((e) => /^[^\s@]+@[^\s@]+$/.test(e)),
  );
  if (emails.size === 0) return null;
  return { emails, code };
}

/** True only when the feature is on and `email` is one of the listed addresses. */
export function isReviewEmail(email: string | null | undefined, env: Env = process.env): boolean {
  if (!email) return false;
  const cfg = reviewLoginConfig(env);
  return !!cfg && cfg.emails.has(normalizeEmail(email));
}

/** Constant-time comparison: hashing first makes both sides the same length. */
export function codeMatches(input: string, expected: string): boolean {
  const a = createHash("sha256").update(input, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

// Budgets. Per IP: GoTrue's sign_in_sign_ups / token_verifications (30 per
// 5 minutes). Per address: wrong codes, so one address can't be ground at
// from many IPs.
export const REVIEW_LIMITS = {
  sendPerIp: { limit: 30, windowMs: 5 * 60_000 },
  verifyPerIp: { limit: 30, windowMs: 5 * 60_000 },
  verifyPerEmail: { limit: 10, windowMs: 5 * 60_000 },
} as const;

export type RateLimitFn = (
  key: string,
  feature: string,
  limit: number,
  windowMs: number,
  options: { failClosed: boolean },
) => Promise<{ allowed: boolean }>;

export interface ReviewDeps {
  rateLimit: RateLimitFn;
  /** Admin generateLink (type magiclink): returns the hashed token, sends nothing. */
  mintTokenHash: (email: string) => Promise<string | null>;
  log?: (message: string, data: Record<string, unknown>) => void;
  now?: () => Date;
  env?: Env;
}

export const INVALID_CODE_MESSAGE = "That code isn't right. Double-check and try again.";
export const TOO_MANY_MESSAGE = "Too many attempts. Please wait a few minutes before trying again.";

export type ReviewSignInResult =
  | { ok: true; tokenHash: string; email: string }
  | { ok: false; status: 400 | 429 | 500; error: string };

/**
 * Check a reviewer code. On success returns a magic-link token hash for the
 * caller to verify (verifyOtp({ token_hash, type: "magiclink" })), which
 * creates the session. Any address that isn't a reviewer address, a disabled
 * feature and a wrong code all get the same answer.
 */
export async function reviewSignIn(
  input: { email: string; code: string; ip: string },
  deps: ReviewDeps,
): Promise<ReviewSignInResult> {
  const env = deps.env ?? process.env;
  const log = deps.log ?? ((m, d) => console.info(m, d));
  const now = deps.now ?? (() => new Date());
  const email = normalizeEmail(input.email || "");
  const code = typeof input.code === "string" ? input.code.trim() : "";

  const ipOk = await deps.rateLimit(input.ip || "unknown", "review-login-verify-ip", REVIEW_LIMITS.verifyPerIp.limit, REVIEW_LIMITS.verifyPerIp.windowMs, { failClosed: true });
  if (!ipOk.allowed) return { ok: false, status: 429, error: TOO_MANY_MESSAGE };

  const cfg = reviewLoginConfig(env);
  if (!cfg || !email || !code || !cfg.emails.has(email)) {
    return { ok: false, status: 400, error: INVALID_CODE_MESSAGE };
  }

  const emailOk = await deps.rateLimit(email, "review-login-verify-email", REVIEW_LIMITS.verifyPerEmail.limit, REVIEW_LIMITS.verifyPerEmail.windowMs, { failClosed: true });
  if (!emailOk.allowed) return { ok: false, status: 429, error: TOO_MANY_MESSAGE };

  if (!codeMatches(code, cfg.code)) {
    log("[auth] reviewer sign-in rejected (wrong code)", { email, at: now().toISOString() });
    return { ok: false, status: 400, error: INVALID_CODE_MESSAGE };
  }

  const tokenHash = await deps.mintTokenHash(email);
  if (!tokenHash) return { ok: false, status: 500, error: "Verification failed. Please try again." };

  log("[auth] reviewer sign-in", { email, at: now().toISOString() });
  return { ok: true, tokenHash, email };
}

/**
 * The web send step for a reviewer address: no email, only the per-IP send
 * budget. Returns false when that budget is spent.
 */
export async function reviewSendAllowed(ip: string, rateLimit: RateLimitFn): Promise<boolean> {
  const r = await rateLimit(ip || "unknown", "review-login-send-ip", REVIEW_LIMITS.sendPerIp.limit, REVIEW_LIMITS.sendPerIp.windowMs, { failClosed: true });
  return r.allowed;
}

/** Sign-in email types the send-email hook drops for a reviewer address. */
export const REVIEW_SUPPRESSED_EMAIL_TYPES: ReadonlySet<string> = new Set(["magiclink", "signup", "email"]);
