import { describe, expect, it } from "vitest";
import { buildNotebookTree, countNotesByNotebook, isPrivateNotebook, notesCountLabel } from "./notebook-tree";
import { note, notebook } from "./test-helpers";

const NBS = [
  notebook({ id: "b", name: "B", displayOrder: 2 }),
  notebook({ id: "a", name: "A", displayOrder: 1 }),
  notebook({ id: "a1", name: "A section", parentId: "a", displayOrder: 1 }),
  notebook({ id: "a2", name: "A private section", parentId: "a", displayOrder: 2, isPrivate: true }),
  notebook({ id: "p", name: "Private", displayOrder: 3, isPrivate: true }),
  notebook({ id: "p1", name: "Section of private", parentId: "p", displayOrder: 1 }),
  notebook({ id: "h", name: "Legacy hidden", displayOrder: 4, isHidden: true }),
  notebook({ id: "orphan", name: "Orphan", parentId: "gone", displayOrder: 5 }),
];
const COUNTS = { a: 2, a1: 3, a2: 4, b: 1, p: 5, p1: 6 };

describe("notebook tree", () => {
  it("orders top-level notebooks and nests sections, with private ones shown", () => {
    const tree = buildNotebookTree(NBS, COUNTS, { showPrivate: true });
    expect(tree.map((n) => n.notebook.id)).toEqual(["a", "b", "p", "h", "orphan"]);
    expect(tree[0].sections.map((s) => s.notebook.id)).toEqual(["a1", "a2"]);
    expect(tree[0].count).toBe(2 + 3 + 4);
    expect(tree[2].sections.map((s) => [s.notebook.id, s.count])).toEqual([["p1", 6]]);
    expect(tree[1].sections).toEqual([]);
  });

  it("hides private notebooks, their sections, and private sections", () => {
    const tree = buildNotebookTree(NBS, COUNTS, { showPrivate: false });
    expect(tree.map((n) => n.notebook.id)).toEqual(["a", "b", "orphan"]);
    expect(tree[0].sections.map((s) => s.notebook.id)).toEqual(["a1"]);
    expect(tree[0].count).toBe(2 + 3);
  });

  it("private covers both the new flag and the legacy hidden one", () => {
    expect(isPrivateNotebook({ isPrivate: true, isHidden: false })).toBe(true);
    expect(isPrivateNotebook({ isPrivate: false, isHidden: true })).toBe(true);
    expect(isPrivateNotebook({ isPrivate: false, isHidden: false })).toBe(false);
  });

  it("counts account notes per notebook and loose, skipping local and trashed notes", () => {
    const c = countNotesByNotebook([
      note({ id: "1", source: "supabase", notebookId: "a" }),
      note({ id: "2", source: "supabase", notebookId: "a" }),
      note({ id: "3", source: "supabase", notebookId: null }),
      note({ id: "4", source: "redis", notebookId: null }),
      note({ id: "5", source: "supabase", notebookId: "a", deletedAt: 1 }),
    ]);
    expect(c).toEqual({ byNotebook: { a: 2 }, loose: 1 });
  });

  it("labels counts", () => {
    expect(notesCountLabel(1)).toBe("1 note");
    expect(notesCountLabel(0)).toBe("0 notes");
  });
});

describe("notebook colour dot", () => {
  it("uses the flat colour cover (what the editor sets), then the named colour, else nothing", async () => {
    const { notebookDotColour, NOTEBOOK_COVER_COLOURS } = await import("./notebook-tree");
    expect(notebookDotColour({ colour: "pink" })).toBe("#EC4899");
    expect(notebookDotColour({ colour: undefined, coverType: "color", coverValue: "#123456" })).toBe("#123456");
    // A colour changed in the editor wins over the stale backfilled name.
    expect(notebookDotColour({ colour: "violet", coverType: "color", coverValue: "#14b8a6" })).toBe("#14b8a6");
    expect(notebookDotColour({ colour: "blue", coverType: "gradient", coverValue: "linear-gradient(x)" })).toBe("#3B82F6");
    expect(NOTEBOOK_COVER_COLOURS).toHaveLength(24);
    expect(NOTEBOOK_COVER_COLOURS[0].hex).toBe("#ef4444");
    expect(notebookDotColour({ coverType: "gradient", coverValue: "linear-gradient(x)" })).toBeNull();
  });
});
