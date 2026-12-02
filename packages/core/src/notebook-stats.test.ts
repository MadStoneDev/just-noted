import { describe, expect, it } from "vitest";
import { activityStreaks, allNotesStats, countWordsInContent, formatShare, localDayNumber, notebookScopeIds, notebookStats } from "./notebook-stats";
import { note, notebook } from "./test-helpers";

// Local-time dates, so the tests pass in any time zone.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

const NBS = [
  notebook({ id: "a", createdAt: at(2026, 1, 1) }),
  notebook({ id: "a1", parentId: "a" }),
  notebook({ id: "a2", parentId: "a", isPrivate: true }),
  notebook({ id: "b" }),
];

describe("notebook stats", () => {
  // 2026-11-30 is a Monday.
  const NOW = at(2026, 12, 2, 9); // Wednesday
  const NOTES = [
    note({ id: "1", notebookId: "a", content: "one two three", createdAt: at(2026, 11, 30), updatedAt: at(2026, 12, 1) }),
    note({ id: "2", notebookId: "a1", content: "# Heading\n\nfour five", createdAt: at(2026, 11, 30, 15), updatedAt: at(2026, 12, 2, 8) }),
    note({ id: "3", notebookId: "a2", content: "private words here", createdAt: at(2026, 11, 20), updatedAt: at(2026, 11, 20) }),
    note({ id: "4", notebookId: "b", content: "elsewhere", createdAt: at(2026, 11, 1), updatedAt: at(2026, 11, 1) }),
    note({ id: "5", notebookId: "a", content: "trashed", deletedAt: at(2026, 12, 1) }),
    note({ id: "6", notebookId: null, source: "redis", content: "local only" }),
    note({ id: "7", notebookId: null, content: "loose" }),
  ];

  it("counts the notebook's notes including its sections, and their activity", () => {
    const s = notebookStats(NBS[0], NOTES, NBS, { now: NOW, showPrivate: true });
    expect(s.notes).toBe(3);
    expect(s.subNotebooks).toBe(2);
    expect(s.words).toBe(3 + 3 + 3);
    // 5 account notes not in Trash (1, 2, 3, 4, 7).
    expect(s.share).toBeCloseTo(3 / 5);
    // Events: Mon 30 Nov (two creations), Tue 1 Dec, Wed 2 Dec, Fri 20 Nov.
    expect(s.mostActiveWeekday).toBe(1);
    expect(s.currentStreak).toBe(3);
    expect(s.longestStreak).toBe(3);
    expect(s.lastEdited).toBe(at(2026, 12, 2, 8));
    expect(s.created).toBe(at(2026, 1, 1));
  });

  it("leaves private sections out while private notebooks are hidden", () => {
    const s = notebookStats(NBS[0], NOTES, NBS, { now: NOW, showPrivate: false });
    expect(s.notes).toBe(2);
    expect(s.subNotebooks).toBe(1);
    expect(notebookScopeIds("a", NBS, { showPrivate: false })).toEqual(["a", "a1"]);
  });

  it("the top level counts every account note, private ones only while shown", () => {
    const all = allNotesStats(NOTES, NBS, { now: NOW, showPrivate: true });
    expect(all).toMatchObject({ notes: 5, subNotebooks: 4, share: 1, words: 3 + 3 + 3 + 1 + 1 });
    expect(all.created).toBe(0); // the helper notebooks a1, a2 and b are created at 0
    const shown = allNotesStats(NOTES, NBS, { now: NOW, showPrivate: false });
    expect(shown).toMatchObject({ notes: 4, subNotebooks: 3 });
    expect(allNotesStats([], [], { now: NOW })).toMatchObject({ notes: 0, share: 0, created: NOW, lastEdited: null });
  });

  it("an empty notebook has no activity", () => {
    const s = notebookStats(NBS[3], [], NBS, { now: NOW });
    expect(s).toMatchObject({ notes: 0, words: 0, share: 0, mostActiveWeekday: null, currentStreak: 0, longestStreak: 0, lastEdited: null });
  });
});

describe("streaks", () => {
  const day = (d: number) => localDayNumber(at(2026, 3, d));
  it("current streak ends today or yesterday; longest is the longest run", () => {
    const days = [1, 2, 3, 4, 8, 9].map(day);
    expect(activityStreaks(days, day(9))).toEqual({ current: 2, longest: 4 });
    expect(activityStreaks(days, day(10))).toEqual({ current: 2, longest: 4 });
    expect(activityStreaks(days, day(11))).toEqual({ current: 0, longest: 4 });
    expect(activityStreaks([], day(1))).toEqual({ current: 0, longest: 0 });
  });
  it("local days are calendar days, across a month end", () => {
    expect(localDayNumber(at(2026, 3, 31, 23)) + 1).toBe(localDayNumber(at(2026, 4, 1, 0)));
    expect(localDayNumber(at(2026, 3, 31, 0))).toBe(localDayNumber(at(2026, 3, 31, 23)));
  });
});

describe("words and share", () => {
  it("counts words like the web", () => {
    expect(countWordsInContent("## Title\n\n- one\n- two")).toBe(3);
    expect(countWordsInContent("<p>Hello <b>there</b></p>")).toBe(2);
    expect(countWordsInContent("")).toBe(0);
  });
  it("formats the share", () => {
    expect(formatShare(0)).toBe("0%");
    expect(formatShare(0.004)).toBe("<1%");
    expect(formatShare(0.456)).toBe("46%");
  });
});
