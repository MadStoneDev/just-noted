// Shared plumbing for the mobile API (/api/v1/*, docs/mobile/PLAN.md §3).
//
// Auth is a bearer token (the Supabase access token the app holds), never a
// cookie, so these routes need no Origin/CSRF check: a browser can't attach
// the header cross-site without the token itself. There are no guest routes:
// guest notes on the phone stay on the device.
//
// Every handler is rate-limited per caller. Results are the same objects the
// server actions return (lib/notes-service.ts), with an
// HTTP status the client can act on: 2xx done; 409 stale (CAS conflict, the
// current note is in the body); 4xx don't retry; 5xx / network: retry later.

import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/utils/rate-limit";
import { runAsBearer } from "@/utils/supabase/server";
import { reportSupabaseConfig } from "@/lib/supabase-config-check";
import type { NoteDb } from "@/lib/notes-service";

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

/** What statusFor reads from a service result. */
export type ServiceResult = {
  success: boolean;
  conflict?: boolean;
  error?: string;
  /** The service rejected the input (e.g. lib/notebooks-service.ts): 400. */
  invalid?: boolean;
  /** A plan limit was reached (e.g. `"notebooks"`, with `max`): 403. */
  limit?: string;
};

/**
 * HTTP status for a service result. Validation errors are 400 (don't retry),
 * a plan limit 403 (don't retry; the body says which limit and its `max`),
 * a missing note 404, a CAS conflict 409; anything else is the server's
 * problem (500): the client keeps the write queued and retries.
 */
export function statusFor(result: ServiceResult): number {
  if (result.success) return 200;
  if (result.conflict) return 409;
  if (result.limit) return 403;
  if (result.invalid) return 400;
  const e = result.error ?? "";
  if (/^Invalid|version_required|too long/i.test(e)) return 400;
  if (/not[_ ]found/i.test(e)) return 404;
  if (/not authenticated/i.test(e)) return 401;
  return 500;
}

export function resultResponse(result: ServiceResult): Response {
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
  if (!url || !anon) {
    reportSupabaseConfig("the API couldn't check a sign-in");
    return null;
  }
  const supabase = createSupabaseJsClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user?.id) {
    // A bad token is normal; a bad server setting isn't, and looks the same to
    // the caller (401). Say so in the logs, once (lib/supabase-config-check.ts).
    reportSupabaseConfig("the API couldn't check a sign-in");
    return null;
  }
  // The web's server-action code asks its client for the user (no argument):
  // answer with the one this token was verified as (runAsBearer).
  const user = data.user;
  supabase.auth.getUser = (async () => ({ data: { user }, error: null })) as typeof supabase.auth.getUser;
  return { supabase, userId: user.id };
}

/**
 * Like withUser, with the web's cookie-based server code (createClient in
 * utils/supabase/server) acting as this bearer caller for the duration of fn.
 */
export async function withUserScope(
  req: Request,
  feature: string,
  fn: (db: NoteDb) => Promise<Response>,
): Promise<Response> {
  return withUser(req, feature, (db) => runAsBearer(db.supabase, () => fn(db)));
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

/**
 * HTTP status for a sharing result (the web's sharingOperation answers):
 * a plan limit 403 (UPGRADE_REQUIRED / COLLAB_LIMIT), no session 401, an
 * unknown person or note 404, an access refusal 403; else 500.
 */
export function shareStatus(r: { success?: boolean; error?: string }): number {
  if (r.success) return 200;
  const e = r.error ?? "";
  if (e === "UPGRADE_REQUIRED" || e === "COLLAB_LIMIT") return 403;
  if (/sign(ed)? in|not signed/i.test(e)) return 401;
  if (/don't have|edit access|expired/i.test(e)) return 403;
  if (/not found|no .*account|permission/i.test(e)) return 404;
  return 500;
}

/**
 * HTTP status for a chat result (the web's chatActions answers): no session
 * 401; no access or a read-only chat 403; sending too fast 429; a bad
 * message or file 400; else 500.
 */
export function chatStatus(r: { success?: boolean; ok?: boolean; error?: string }): number {
  if (r.success || r.ok) return 200;
  const e = r.error ?? "";
  if (/^sign in/i.test(e)) return 401;
  if (/access|read-only|can't edit/i.test(e)) return 403;
  if (/too fast/i.test(e)) return 429;
  if (/empty|too long|too large|supported|invalid|didn't complete/i.test(e)) return 400;
  return 500;
}
