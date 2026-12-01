// The Trash's countdown, the web's (trash-view.tsx): days left until a
// trashed note is gone for good, coloured red under 3 days, amber under 14.
export const DAY_MS = 86_400_000;

export function trashDaysLeft(recoverableUntil: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((recoverableUntil - now) / DAY_MS));
}

export type CountdownTone = "danger" | "warn" | "muted";

export function trashCountdownTone(daysLeft: number): CountdownTone {
  return daysLeft < 3 ? "danger" : daysLeft < 14 ? "warn" : "muted";
}

export function trashCountdownLabel(daysLeft: number): string {
  if (daysLeft <= 0) return "Deleted for good today";
  return daysLeft === 1 ? "1 day left" : `${daysLeft} days left`;
}

/** The line under the Trash heading, as the web says it. */
export function trashSummary(count: number, retentionDays: number): string {
  if (count === 0) return `Deleted notes appear here for ${retentionDays} days, then they're gone for good.`;
  return `${count} note${count !== 1 ? "s" : ""} · deleted notes are removed after ${retentionDays} days`;
}
