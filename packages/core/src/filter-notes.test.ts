import { describe, expect, it } from "vitest";
import {
  filterAndSortNotes,
  getDescendantNotebookIds,
  getEffectivelyHiddenNotebookIds,
  type NoteFilterOpts,
} from "./filter-notes";
import { note, notebook } from "./test-helpers";

const ALL: NoteFilterOpts = {
  searchQuery: "",
  filterSource: "all",
  filterPinned: "all",
  activeNotebookId: null,
  filterTagIds: [],
  sortBy: "manual",
};
const ids = (ns: { id: string }[]) => ns.map((n) => n.id);

describe("filterAndSortNotes", () => {
  it("excludes trashed notes", () => {
    const out = filterAndSortNotes([note({ id: "a" }), note({ id: "b", deletedAt: 5 })], [], {}, ALL);
    expect(ids(out)).toEqual(["a"]);
  });

  it("manual sort: order-0 (new) notes first, then pinned, then by order", () => {
    const notes = [
      note({ id: "o3", order: 3 }),
      note({ id: "o1", order: 1 }),
      note({ id: "pin", order: 5, isPinned: true }),
      note({ id: "new-old", order: 0, createdAt: 10 }),
      note({ id: "new-new", order: 0, createdAt: 20 }),
    ];
    expect(ids(filterAndSortNotes(notes, [], {}, ALL))).toEqual(["new-new", "new-old", "pin", "o1", "o3"]);
  });

  it("edited sort keeps pinned on top, newest edit first", () => {
    const notes = [
      note({ id: "old", updatedAt: 1 }),
      note({ id: "new", updatedAt: 3 }),
      note({ id: "pin", updatedAt: 2, isPinned: true }),
    ];
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, sortBy: "edited" }))).toEqual(["pin", "new", "old"]);
  });

  it("created and title sorts", () => {
    const notes = [note({ id: "b", title: "Banana", createdAt: 1 }), note({ id: "a", title: "apple", createdAt: 2 })];
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, sortBy: "created" }))).toEqual(["a", "b"]);
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, sortBy: "title" }))).toEqual(["a", "b"]);
  });

  it("notebook sort groups by notebook, pinned first within a group, loose notes last", () => {
    const notes = [
      note({ id: "loose", notebookId: null }),
      note({ id: "b1", notebookId: "nb-b" }),
      note({ id: "a1", notebookId: "nb-a", updatedAt: 5 }),
      note({ id: "a-pin", notebookId: "nb-a", isPinned: true, updatedAt: 1 }),
    ];
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, sortBy: "notebook" }))).toEqual([
      "a-pin",
      "a1",
      "b1",
      "loose",
    ]);
  });

  it("All Notes hides notes in hidden notebooks and their children", () => {
    const nbs = [notebook({ id: "h", isHidden: true }), notebook({ id: "child", parentId: "h" }), notebook({ id: "v" })];
    const notes = [
      note({ id: "in-h", notebookId: "h" }),
      note({ id: "in-child", notebookId: "child" }),
      note({ id: "in-v", notebookId: "v" }),
      note({ id: "loose" }),
    ];
    expect(ids(filterAndSortNotes(notes, nbs, {}, ALL)).sort()).toEqual(["in-v", "loose"]);
  });

  it("a notebook view includes visible children, and hidden children only when asked", () => {
    const nbs = [
      notebook({ id: "p" }),
      notebook({ id: "c-vis", parentId: "p" }),
      notebook({ id: "c-hid", parentId: "p", isHidden: true }),
    ];
    const notes = [
      note({ id: "p1", notebookId: "p" }),
      note({ id: "cv", notebookId: "c-vis" }),
      note({ id: "ch", notebookId: "c-hid" }),
    ];
    expect(ids(filterAndSortNotes(notes, nbs, {}, { ...ALL, activeNotebookId: "p" })).sort()).toEqual(["cv", "p1"]);
    const showing = nbs.map((n) => (n.id === "p" ? { ...n, showHiddenChildren: true } : n));
    expect(ids(filterAndSortNotes(notes, showing, {}, { ...ALL, activeNotebookId: "p" })).sort()).toEqual([
      "ch",
      "cv",
      "p1",
    ]);
  });

  it('"loose" shows cloud notes without a notebook', () => {
    const notes = [note({ id: "loose" }), note({ id: "nb", notebookId: "x" }), note({ id: "guest", source: "redis" })];
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, activeNotebookId: "loose" }))).toEqual(["loose"]);
  });

  it("filters by source, pin and tags", () => {
    const notes = [note({ id: "cloud" }), note({ id: "local", source: "redis" }), note({ id: "pin", isPinned: true })];
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, filterSource: "local" }))).toEqual(["local"]);
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, filterSource: "cloud" })).sort()).toEqual(["cloud", "pin"]);
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, filterPinned: "pinned" }))).toEqual(["pin"]);
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, filterPinned: "unpinned" })).sort()).toEqual([
      "cloud",
      "local",
    ]);
    const tags = { cloud: ["t1"], local: ["t2"] };
    expect(ids(filterAndSortNotes(notes, [], tags, { ...ALL, filterTagIds: ["t2", "t9"] }))).toEqual(["local"]);
  });

  it("searches title and body case-insensitively, ignoring empty-line markers", () => {
    const notes = [
      note({ id: "t", title: "Grocery List" }),
      note({ id: "b", content: "buy MILK" }),
      note({ id: "m", content: "&nbsp;" }),
    ];
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, searchQuery: "milk" }))).toEqual(["b"]);
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, searchQuery: "grocery" }))).toEqual(["t"]);
    expect(ids(filterAndSortNotes(notes, [], {}, { ...ALL, searchQuery: "nbsp" }))).toEqual([]);
    expect(filterAndSortNotes(notes, [], {}, { ...ALL, searchQuery: "   " })).toHaveLength(3);
  });

  it("does not mutate its input", () => {
    const notes = [note({ id: "b", order: 2 }), note({ id: "a", order: 1 })];
    filterAndSortNotes(notes, [], {}, ALL);
    expect(ids(notes)).toEqual(["b", "a"]);
  });
});

describe("notebook helpers", () => {
  it("finds direct children and effectively hidden notebooks", () => {
    const nbs = [notebook({ id: "p", isHidden: true }), notebook({ id: "c", parentId: "p" }), notebook({ id: "x" })];
    expect(getDescendantNotebookIds("p", nbs)).toEqual(["c"]);
    expect([...getEffectivelyHiddenNotebookIds(nbs)].sort()).toEqual(["c", "p"]);
  });
});
