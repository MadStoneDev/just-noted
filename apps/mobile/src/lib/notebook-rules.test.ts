import { describe, expect, it } from "vitest";
import type { CombinedNote, Notebook, Tag } from "@justnoted/core";
import {
  atNotebookCap,
  chunk,
  gridLevel,
  moveTree,
  nestOptions,
  nextTagColour,
  notebookStatsRows,
  notebookCapLabel,
  parentChoices,
  pruneTagFilter,
  tagsOfNote,
  tagErrorText,
  tint,
} from "./notebook-rules";

const nb = (over: Partial<Notebook> & { id: string }): Notebook => ({
  owner: "u",
  name: over.id,
  colour: "violet",
  cover: { type: "gradient" },
  description: null,
  goal: null,
  isPrivate: false,
  isPublished: false,
  sortIndex: 0,
  parentId: null,
  coverType: "color",
  coverValue: "",
  displayOrder: 0,
  wordGoal: 0,
  isHidden: false,
  showHiddenChildren: false,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const note = (over: Partial<CombinedNote> & { id: string }): CombinedNote => ({
  author: "u",
  title: over.id,
  content: "",
  isPinned: false,
  isPrivate: false,
  isCollapsed: false,
  order: 1,
  createdAt: 0,
  updatedAt: 0,
  source: "supabase",
  contentFormat: "markdown",
  notebookId: null,
  ...over,
});
const tag = (id: string, color = "#ef4444"): Tag => ({ id, owner: "u", name: id, color, createdAt: 0 });

const NBS = [
  nb({ id: "a", displayOrder: 1 }),
  nb({ id: "a1", parentId: "a", displayOrder: 1 }),
  nb({ id: "a2", parentId: "a", displayOrder: 2, isPrivate: true }),
  nb({ id: "b", displayOrder: 2 }),
  nb({ id: "p", displayOrder: 3, isPrivate: true }),
  nb({ id: "orphan", parentId: "gone", displayOrder: 4 }),
];

describe("plan cap", () => {
  it("shows the cap on a capped plan only", () => {
    expect(notebookCapLabel({ limits: { maxNotebooks: 10 } }, 3)).toBe("3 of 10 notebooks");
    expect(notebookCapLabel({ limits: { maxNotebooks: -1 } }, 3)).toBeNull();
    expect(notebookCapLabel(null, 3)).toBeNull();
    expect(atNotebookCap({ limits: { maxNotebooks: 3 } }, 3)).toBe(true);
    expect(atNotebookCap({ limits: { maxNotebooks: -1 } }, 300)).toBe(false);
  });
});

describe("nesting", () => {
  it("offers top-level notebooks as parents, private ones only when shown", () => {
    expect(parentChoices(NBS, { showPrivate: true }).map((n) => n.id)).toEqual(["a", "b", "p", "orphan"]);
    expect(parentChoices(NBS, { showPrivate: false }).map((n) => n.id)).toEqual(["a", "b", "orphan"]);
  });

  it("a notebook with sub-notebooks can't be nested", () => {
    const o = nestOptions(NBS[0], NBS, { showPrivate: true });
    expect(o.targets).toEqual([]);
    expect(o.reason).toMatch(/sub-notebooks/);
    expect(o.canMoveToTop).toBe(false);
  });

  it("a section can move under another top-level notebook or to the top", () => {
    const o = nestOptions(NBS[1], NBS, { showPrivate: false });
    expect(o.targets.map((n) => n.id)).toEqual(["b", "orphan"]);
    expect(o.canMoveToTop).toBe(true);
  });

  it("a top-level notebook without sections lists the others", () => {
    const o = nestOptions(NBS[3], NBS, { showPrivate: true });
    expect(o.targets.map((n) => n.id)).toEqual(["a", "p", "orphan"]);
    expect(o.canMoveToTop).toBe(false);
  });

  it("says so when there's nowhere to go", () => {
    const only = [nb({ id: "x" })];
    expect(nestOptions(only[0], only, { showPrivate: true })).toMatchObject({ targets: [], reason: expect.stringMatching(/no other/) });
  });
});

describe("grid levels", () => {
  const NOTES = [
    note({ id: "n1", notebookId: "a" }),
    note({ id: "n2", notebookId: "a1" }),
    note({ id: "n3", notebookId: "a2" }),
    note({ id: "n4", notebookId: null }),
    note({ id: "n5", notebookId: null, source: "redis" }),
    note({ id: "n6", notebookId: null, deletedAt: 1 }),
  ];

  it("top level: notebooks with their counts, loose notes only with Everything", () => {
    const lv = gridLevel(null, NBS, NOTES, { showPrivate: false, everything: true });
    expect(lv.notebooks.map((g) => [g.notebook.id, g.count, g.subNotebooks])).toEqual([
      ["a", 2, 1],
      ["b", 0, 0],
      ["orphan", 0, 0],
    ]);
    expect(lv.notes.map((n) => n.id)).toEqual(["n4"]);
    expect(gridLevel(null, NBS, NOTES, { showPrivate: false, everything: false }).notes).toEqual([]);
  });

  it("a notebook: its sub-notebooks and its own notes", () => {
    const lv = gridLevel("a", NBS, NOTES, { showPrivate: true, everything: false });
    expect(lv.notebooks.map((g) => [g.notebook.id, g.count])).toEqual([
      ["a1", 1],
      ["a2", 1],
    ]);
    expect(lv.notes.map((n) => n.id)).toEqual(["n1"]);
    expect(gridLevel("a1", NBS, NOTES, { showPrivate: true, everything: false }).notes.map((n) => n.id)).toEqual(["n2"]);
  });

  it("chunks rows", () => {
    expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
    expect(chunk([], 2)).toEqual([]);
  });
});

describe("tags", () => {
  const TAGS = [tag("t1", "#ef4444"), tag("t2", "#f97316")];
  it("drops filter ids of deleted tags", () => {
    expect(pruneTagFilter(["t1", "gone"], TAGS)).toEqual(["t1"]);
  });
  it("lists a note's tags in tag order", () => {
    expect(tagsOfNote("n", { n: ["t2", "t1", "gone"] }, TAGS).map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(tagsOfNote("x", {}, TAGS)).toEqual([]);
  });
  it("picks an unused colour", () => {
    expect(nextTagColour(TAGS)).toBe("#eab308");
    expect(nextTagColour([])).toBe("#ef4444");
  });
  it("tints six-digit colours only", () => {
    expect(tint("#ef4444", "26")).toBe("#ef444426");
    expect(tint("red", "26")).toBe("red");
  });
});

describe("tag errors", () => {
  it("says a network failure needs a connection", () => {
    expect(tagErrorText("TypeError: Network request failed")).toMatch(/^Changing tags needs a connection/);
    expect(tagErrorText("A tag with this name already exists")).toBe("A tag with this name already exists");
  });
});

describe("move tree", () => {
  const ids = (t: ReturnType<typeof moveTree>) => t.map((n) => [n.notebook.id, n.sections.map((c) => c.notebook.id)]);
  it("hides private notebooks unless shown, keeping the note's current one", () => {
    expect(ids(moveTree(NBS, { showPrivate: true, current: null }))).toEqual([["a", ["a1", "a2"]], ["b", []], ["p", []], ["orphan", []]]);
    expect(ids(moveTree(NBS, { showPrivate: false, current: null }))).toEqual([["a", ["a1"]], ["b", []], ["orphan", []]]);
    expect(ids(moveTree(NBS, { showPrivate: false, current: "a2" }))).toEqual([["a", ["a1", "a2"]], ["b", []], ["orphan", []]]);
    expect(ids(moveTree(NBS, { showPrivate: false, current: "p" }))).toEqual([["a", ["a1"]], ["b", []], ["p", []], ["orphan", []]]);
  });
});

describe("stats rows", () => {
  it("labels the stats", () => {
    const now = new Date(2026, 11, 2, 12).getTime();
    const rows = notebookStatsRows(
      { words: 12345, notes: 3, subNotebooks: 1, share: 0.25, mostActiveWeekday: 1, currentStreak: 1, longestStreak: 4, lastEdited: now - 5 * 60_000, created: now },
      now,
    );
    expect(Object.fromEntries(rows.map((r) => [r.label, r.value]))).toMatchObject({
      Words: "12,345",
      "Share of all notes": "25%",
      "Most active day": "Monday",
      "Current streak": "1 day",
      "Longest streak": "4 days",
      "Last edited": "5m ago",
    });
    const empty = notebookStatsRows({ words: 0, notes: 0, subNotebooks: 0, share: 0, mostActiveWeekday: null, currentStreak: 0, longestStreak: 0, lastEdited: null, created: now }, now);
    expect(empty.find((r) => r.label === "Most active day")?.value).toBe("—");
  });

  it("the grid's top level: notebooks instead of sub-notebooks, no share, first note", () => {
    const now = new Date(2026, 11, 2, 12).getTime();
    const st = { words: 10, notes: 2, subNotebooks: 3, share: 1, mostActiveWeekday: null, currentStreak: 0, longestStreak: 0, lastEdited: null, created: now };
    const labels = notebookStatsRows(st, now, { topLevel: true }).map((r) => r.label);
    expect(labels).toEqual(["Words", "Notes", "Notebooks", "Most active day", "Current streak", "Longest streak", "Last edited", "First note"]);
  });
});
