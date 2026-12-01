// Trash retention policy — how long a soft-deleted note stays recoverable.
//
// Retention is enforced in two places that must agree:
//   1. The Trash view *hides* notes older than the user's window, so the
//      window takes effect immediately without waiting on any job.
//   2. A cron (see /api/admin/cleanup) *hard-deletes* rows past PHYSICAL_PURGE_DAYS.
//
// PHYSICAL_PURGE_DAYS sits just beyond the largest window a user can choose, so
// no tier or setting ever loses a note it should still be able to see, and
// nothing physically lingers much past ~3 months.

import type { SubscriptionTier } from "@/types/subscription";
import { PLANS } from "@/lib/plans";

// Per-plan retention comes from the single plan config; these are convenience
// re-exports so callers don't reach into PLANS for a single number.
export const DRAFT_RETENTION_DAYS = PLANS.draft.retention.trashDays; // 30
export const SCRIBE_RETENTION_OPTIONS = PLANS.scribe.retention.trashOptions; // [60, 90]
export const DEFAULT_SCRIBE_RETENTION_DAYS = PLANS.scribe.retention.trashDays; // 60

// Operational backstop (not a plan fact): a cron hard-deletes rows past this,
// just beyond the largest window a user can choose, so nothing lingers much
// past ~3 months and no chosen window ever loses a note early.
export const PHYSICAL_PURGE_DAYS = 91;

export type ScribeRetentionDays = (typeof SCRIBE_RETENTION_OPTIONS)[number];

export function isScribeRetentionDays(n: unknown): n is ScribeRetentionDays {
  return (SCRIBE_RETENTION_OPTIONS as readonly number[]).includes(n as number);
}

/**
 * When a trashed note stops being recoverable (ms). The window is measured from
 * max(deletedAt, graceAnchor): on downgrade, graceAnchor is the date paid access
 * ended, so notes trashed under a longer Scribe window keep 30 days from the
 * downgrade date instead of being purged early. graceAnchor 0 = no grace. Pure
 * so the downgrade trash behaviour is testable.
 */
export function recoverableUntilMs(
  deletedAtMs: number,
  graceAnchorMs: number,
  retentionDays: number,
): number {
  return Math.max(deletedAtMs, graceAnchorMs) + retentionDays * 86400000;
}

/**
 * The retention window (in days) the user's Trash should honour. Draft is fixed
 * at 30; Scribe honours the stored preference (60 or 90), defaulting to 60.
 */
export function resolveRetentionDays(
  tier: SubscriptionTier,
  scribePref?: number | null,
): number {
  if (tier === "scribe") {
    return isScribeRetentionDays(scribePref)
      ? scribePref
      : DEFAULT_SCRIBE_RETENTION_DAYS;
  }
  return DRAFT_RETENTION_DAYS;
}

/**
 * The trashed notes still recoverable at `now`, each with the time it stops
 * being recoverable (ms). The web's Trash view and the mobile API's
 * /api/v1/notes/trash both filter through this, so a note past the window is
 * hidden on both at the same moment. A note without deletedAt counts as
 * deleted at 0 (hidden), as in the Trash view.
 */
export function recoverableTrash<T extends { deletedAt?: number | null }>(
  notes: readonly T[],
  retentionDays: number,
  graceAnchorMs: number,
  now: number = Date.now(),
): Array<T & { recoverableUntil: number }> {
  const out: Array<T & { recoverableUntil: number }> = [];
  for (const n of notes) {
    const recoverableUntil = recoverableUntilMs(n.deletedAt ?? 0, graceAnchorMs, retentionDays);
    if (recoverableUntil > now) out.push({ ...n, recoverableUntil });
  }
  return out;
}
