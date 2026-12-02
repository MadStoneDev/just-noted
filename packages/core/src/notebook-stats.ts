// A notebook's stats (the app's notebooks grid, the stats side sheet): words,
// notes, sub-notebooks, its share of all notes, the most active weekday, the
// current and longest streak of days with activity, last edited and created.
// A notebook's notes include its sub-notebooks' (visible ones: a private
// sub-notebook only counts while private notebooks are shown).
// Activity = a note created or edited that day (createdAt/updatedAt), in the
// device's local time.

import type { CombinedNote } from "./combined-notes";
import type { Notebook } from "./notebook";
import { getDescendantNotebookIds } from "./filter-notes";
import { stripEmptyLineMarkers } from "./empty-line-marker";
import { isPrivateNotebook } from "./notebook-tree";

export interface NotebookStats {
  words: number;
  notes: number;
  subNotebooks: number;
  /** Fraction (0–1) of all account notes (not in Trash) that are in this notebook. */
  share: number;
  /** 0 = Sunday … 6 = Saturday; null without notes. Ties go to the earliest day of the week. */
  mostActiveWeekday: number | null;
  /** Consecutive days with activity ending today (or yesterday: today isn't over yet). */
  currentStreak: number;
  longestStreak: number;
  /** ms; null without notes. */
  lastEdited: number | null;
  /** The notebook's own creation time (ms). */
  created: number;
}

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/**
 * Words in a note's body: the web's rule (src/utils/word-count.ts
 * countWordsInContent, which the web's notebooks grid sums), so the phone and
 * the website give the same number.
 */
export function countWordsInContent(content: string): number {
  const text = stripEmptyLineMarkers(content || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[#*_~`>\-\[\]]/g, " ");
  return text.split(/\s+/).filter(Boolean).length;
}

/** Days since 1970-01-01 in the device's local time (DST-safe). */
export function localDayNumber(ms: number): number {
  const d = new Date(ms);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

/** Streaks over a set of local day numbers: the longest run, and the run ending today or yesterday. */
export function activityStreaks(days: Iterable<number>, today: number): { current: number; longest: number } {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && sorted[i] === sorted[i - 1] + 1 ? run + 1 : 1;
    if (run > longest) longest = run;
  }
  const set = new Set(sorted);
  let start = set.has(today) ? today : set.has(today - 1) ? today - 1 : null;
  let current = 0;
  while (start !== null && set.has(start)) {
    current++;
    start--;
  }
  return { current, longest };
}

/** The notebook and its (visible) sub-notebooks' ids. */
export function notebookScopeIds(notebookId: string, notebooks: Notebook[], { showPrivate }: { showPrivate: boolean }): string[] {
  const children = getDescendantNotebookIds(notebookId, notebooks).filter((id) => {
    if (showPrivate) return true;
    const nb = notebooks.find((n) => n.id === id);
    return !!nb && !isPrivateNotebook(nb);
  });
  return [notebookId, ...children];
}

export function notebookStats(
  notebook: Notebook,
  notes: readonly CombinedNote[],
  notebooks: Notebook[],
  { now, showPrivate = true }: { now: number; showPrivate?: boolean },
): NotebookStats {
  const scope = notebookScopeIds(notebook.id, notebooks, { showPrivate });
  const inScope = new Set(scope);
  const account = notes.filter((n) => n.source === "supabase" && !n.deletedAt);
  const mine = account.filter((n) => !!n.notebookId && inScope.has(n.notebookId));
  return {
    ...activityOf(mine, now),
    subNotebooks: scope.length - 1,
    share: account.length ? mine.length / account.length : 0,
    created: notebook.createdAt,
  };
}

/**
 * The grid's top level: every account note not in Trash (a note in a private
 * notebook only while private notebooks are shown), with `subNotebooks` = the
 * visible notebooks, `share` = 1 and `created` = the earliest note or notebook.
 */
export function allNotesStats(
  notes: readonly CombinedNote[],
  notebooks: Notebook[],
  { now, showPrivate = true }: { now: number; showPrivate?: boolean },
): NotebookStats {
  const hidden = new Set<string>();
  if (!showPrivate) {
    for (const nb of notebooks) {
      if (isPrivateNotebook(nb)) for (const id of [nb.id, ...getDescendantNotebookIds(nb.id, notebooks)]) hidden.add(id);
    }
  }
  const visibleNotebooks = notebooks.filter((nb) => !hidden.has(nb.id));
  const mine = notes.filter((n) => n.source === "supabase" && !n.deletedAt && !(n.notebookId && hidden.has(n.notebookId)));
  const times = [...mine.map((n) => n.createdAt), ...visibleNotebooks.map((nb) => nb.createdAt)];
  return {
    ...activityOf(mine, now),
    subNotebooks: visibleNotebooks.length,
    share: mine.length ? 1 : 0,
    created: times.length ? Math.min(...times) : now,
  };
}

function activityOf(mine: readonly CombinedNote[], now: number) {
  let words = 0;
  let lastEdited: number | null = null;
  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  const days = new Set<number>();
  const event = (ms: number) => {
    weekdays[new Date(ms).getDay()]++;
    days.add(localDayNumber(ms));
  };
  for (const n of mine) {
    words += countWordsInContent(n.content ?? "");
    if (lastEdited === null || n.updatedAt > lastEdited) lastEdited = n.updatedAt;
    event(n.createdAt);
    if (n.updatedAt > n.createdAt) event(n.updatedAt);
  }

  let mostActiveWeekday: number | null = null;
  for (let d = 0; d < 7; d++) {
    if (weekdays[d] > 0 && (mostActiveWeekday === null || weekdays[d] > weekdays[mostActiveWeekday])) mostActiveWeekday = d;
  }
  const { current, longest } = activityStreaks(days, localDayNumber(now));
  return { words, notes: mine.length, mostActiveWeekday, currentStreak: current, longestStreak: longest, lastEdited };
}

/** "12%", "<1%" for a small non-zero share, "0%". */
export function formatShare(share: number): string {
  if (share <= 0) return "0%";
  const pct = Math.round(share * 100);
  return pct === 0 ? "<1%" : `${pct}%`;
}
