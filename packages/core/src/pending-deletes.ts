// Pending-delete rules shared by the web (IndexedDB, src/utils/pending-deletes.ts)
// and the app (SQLite). A delete hides the note at once; until a fetched
// server list no longer has it live, every list rebuilt from server data keeps
// it hidden (no "ghost notes"), and a delete still unconfirmed after a grace
// period is sent again. Pure: the caller owns the storage.

import type { CombinedNote, NoteSource } from "./combined-notes";

export interface PendingDelete {
  id: string;
  source: NoteSource;
  /** Cloud notes: the account that deleted it (null for guest notes). */
  account: string | null;
  /** When it was deleted (ms). */
  at: number;
}

/** A delete call younger than this may still be in flight: don't resend it. */
export const RESEND_GRACE_MS = 15_000;

/**
 * A note list as it should be shown: notes with a pending delete stay hidden
 * (kept as tombstones, like the optimistic delete), whatever the server said.
 */
export function hidePendingDeletes(
  notes: CombinedNote[],
  pending: ReadonlySet<string>,
  now: number = Date.now(),
): CombinedNote[] {
  if (pending.size === 0) return notes;
  let changed = false;
  const out = notes.map((n) => {
    if (!pending.has(n.id) || n.deletedAt) return n;
    changed = true;
    return { ...n, deletedAt: now };
  });
  return changed ? out : notes;
}

/**
 * Compare this device's pending deletes with a fresh server list.
 * - `confirmed`: the server no longer has the note live → clear the entry.
 * - `resend`: the server still has it live, older than `graceMs` (so not just a
 *   call still in flight), e.g. the page reloaded before the call landed →
 *   send it again (the queue collapses repeats; a repeat delete is a no-op).
 * Only sources whose fetch succeeded are judged, and a cloud entry only by the
 * account that made it (another account's list can't see its notes).
 */
export function settlePendingDeletes(
  pending: PendingDelete[],
  serverNotes: CombinedNote[],
  fetched: { redis: boolean; supabase: boolean },
  activeAccount: string | null,
  now: number = Date.now(),
  graceMs: number = RESEND_GRACE_MS,
): { confirmed: string[]; resend: PendingDelete[] } {
  const live = new Set(serverNotes.filter((n) => !n.deletedAt).map((n) => n.id));
  const confirmed: string[] = [];
  const resend: PendingDelete[] = [];
  for (const e of pending) {
    if (e.source === "redis" ? !fetched.redis : !fetched.supabase) continue;
    if (e.source === "supabase" && e.account !== activeAccount) continue;
    if (live.has(e.id)) {
      if (now - e.at >= graceMs) resend.push(e);
    }
    else confirmed.push(e.id);
  }
  return { confirmed, resend };
}
