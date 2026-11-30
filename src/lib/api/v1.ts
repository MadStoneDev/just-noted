// Shared plumbing for the mobile API (/api/v1/*, docs/mobile/PLAN.md §3).
//
// Auth is a bearer token (the Supabase access token the app holds), never a
// cookie, so these routes need no Origin/CSRF check: a browser can't attach
// the header cross-site without the token itself. Guest routes authenticate
// with the guest id plus the device secret (lib/api/guest-auth.ts).
//
// Every handler is rate-limited per caller. Results are the same objects the
// server actions return (lib/notes-service.ts, lib/guest-notes.ts), with an
// HTTP status the client can act on: 2xx done; 409 stale (CAS conflict, the
// current note is in the body); 4xx don't retry; 5xx / network: retry later.

import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/utils/rate-limit";
import type { NoteDb } from "@/lib/notes-service";
import { authenticateGuest, GUEST_ID_HEADER, GUEST_SECRET_HEADER } from "@/lib/api/guest-auth";

export const API_VERSION = 1;

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(status: number, error: string, extra?: Record<string, unknown>): Response {
  return json({ success: false, error, ...extra }, status);
}

/** The request body as JSON, or undefined when it is missing or not JSON. */
export async function readJson(req: Request): Promise<Record<string, unknown> | undefined> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export function clientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown"
  );
}

/**
 * HTTP status for a service result. Validation errors are 400 (don't retry),
 * a missing note 404, a CAS conflict 409; anything else is the server's
 * problem (500): the client keeps the write queued and retries.
 */
export function statusFor(result: { success: boolean; conflict?: boolean; error?: string }): number {
  if (result.success) return 200;
  if (result.conflict) return 409;
  const e = result.error ?? "";
  if (/^Invalid|version_required|too long/i.test(e)) return 400;
  if (/not[_ ]found/i.test(e)) return 404;
  if (/not authenticated/i.test(e)) return 401;
  return 500;
}

export function resultResponse(result: { success: boolean; conflict?: boolean; error?: string }): Response {
  return json(result, statusFor(result));
}

const NOTE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isNoteId(v: unknown): v is string {
  return typeof v === "string" && NOTE_ID_RE.test(v);
}

function bearerToken(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

/**
 * The caller's Supabase client (acting as them, under RLS) and user id, from
 * the bearer access token. Null when there is no token or it isn't valid.
 */
export async function bearerUser(req: Request): Promise<NoteDb | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  const supabase = createSupabaseJsClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user?.id) return null;
  return { supabase, userId: data.user.id };
}

// Per-caller budgets. Saves while typing are ~1 every 1–2 s per open note;
// these leave room for a burst of queued writes replaying after reconnect.
const RATE = { limit: 600, windowMs: 60_000 };

async function rateLimited(who: string, feature: string): Promise<boolean> {
  const rl = await checkRateLimit(who, `api-v1:${feature}`, RATE.limit, RATE.windowMs);
  return !rl.allowed;
}

/** Run `fn` for a bearer-authenticated, rate-limited account request. */
export async function withUser(
  req: Request,
  feature: string,
  fn: (db: NoteDb) => Promise<Response>,
): Promise<Response> {
  const db = await bearerUser(req);
  if (!db) return fail(401, "User not authenticated");
  if (await rateLimited(db.userId, feature)) return fail(429, "Too many requests");
  return fn(db);
}

/** Run `fn` for a guest request (guest id + device secret), rate-limited. */
export async function withGuest(
  req: Request,
  feature: string,
  fn: (guestId: string, secret: string) => Promise<Response>,
): Promise<Response> {
  const guestId = req.headers.get(GUEST_ID_HEADER) ?? "";
  const secret = req.headers.get(GUEST_SECRET_HEADER) ?? "";
  if (await rateLimited(`${guestId || "none"}:${clientIp(req)}`, `guest:${feature}`)) {
    return fail(429, "Too many requests");
  }
  const auth = await authenticateGuest(guestId, secret);
  if (!auth.ok) return fail(auth.status, auth.error);
  return fn(guestId, secret);
}
