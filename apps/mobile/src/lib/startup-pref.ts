// "When I open JustNoted" (Settings › Appearance; the web has the same). Kept
// per account in user_settings.settings.startup (read and written directly
// under RLS, as the web's server actions do), cached in the account's SQLite
// meta so a cold start decides at once, offline too. Local notes (no account)
// always reopen the last note.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeOnOpen, withOnOpen, type OnOpen } from "@justnoted/core";

export const ON_OPEN_META = "onOpen";

/** The cached choice from an account's meta ("last" when nothing cached). */
export function cachedOnOpen(raw: string | null): OnOpen {
  return raw === "fresh" ? "fresh" : "last";
}

/**
 * Whether this launch starts with nothing open: only for an account whose
 * cached choice is "Start fresh".
 */
export function launchesFresh(signedIn: boolean, raw: string | null): boolean {
  return signedIn && cachedOnOpen(raw) === "fresh";
}

export async function fetchOnOpen(db: SupabaseClient, userId: string): Promise<OnOpen | null> {
  const { data, error } = await db.from("user_settings").select("settings").eq("user_id", userId).maybeSingle();
  if (error) return null;
  return sanitizeOnOpen((data as { settings?: unknown } | null)?.settings);
}

/** Read-modify-write, keeping every other setting (the web's writeSettings). */
export async function saveOnOpen(db: SupabaseClient, userId: string, v: OnOpen): Promise<boolean> {
  const { data, error } = await db.from("user_settings").select("settings").eq("user_id", userId).maybeSingle();
  if (error) return false;
  const next = withOnOpen((data as { settings?: unknown } | null)?.settings, v);
  const { error: e2 } = await db
    .from("user_settings")
    .upsert({ user_id: userId, settings: next, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  return !e2;
}
