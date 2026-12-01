import { describe, it, expect } from "vitest";
import { manualReorderChanges } from "./manual-reorder";
import type { CombinedNote } from "@/types/combined-notes";

const note = (id: string, order: number, extra: Partial<CombinedNote> = {}) =>
  ({ id, order, isPinned: false, createdAt: 0, deletedAt: null, notebookId: null, source: "supabase", ...extra }) as unknown as CombinedNote;

describe("manualReorderChanges", () => {
  it("moves within the FULL list, so hidden notes' orders never collide", () => {
    // Notebook X shows x1, x2 only; o1..o3 are elsewhere.
    const notes = [note("o1", 1), note("x1", 2), note("o2", 3), note("x2", 4), note("o3", 5)];
    // Drop x2 on x1 (as seen in the notebook): x2 takes x1's place.
    expect(manualReorderChanges(notes, "x2", "x1")).toEqual([
      { id: "x2", order: 2 },
      { id: "x1", order: 3 },
      { id: "o2", order: 4 },
    ]);
  });

  it("compares with the ORIGINAL orders: gaps get renumbered, nothing is 0", () => {
    const notes = [note("a", 10), note("b", 20), note("c", 30)];
    const changes = manualReorderChanges(notes, "c", "b");
    expect(changes).toEqual([
      { id: "a", order: 1 },
      { id: "c", order: 2 },
      { id: "b", order: 3 },
    ]);
    expect(changes.every((c) => c.order > 0)).toBe(true);
  });

  it("returns only changed notes and ignores trashed ones", () => {
    const notes = [note("a", 1), note("t", 2, { deletedAt: 5 } as Partial<CombinedNote>), note("b", 2), note("c", 3)];
    expect(manualReorderChanges(notes, "c", "b")).toEqual([
      { id: "c", order: 2 },
      { id: "b", order: 3 },
    ]);
  });

  it("keeps pinned notes first", () => {
    const notes = [note("p", 1, { isPinned: true }), note("a", 2), note("b", 3)];
    expect(manualReorderChanges(notes, "b", "p")).toEqual([
      { id: "b", order: 2 },
      { id: "a", order: 3 },
    ]);
  });

  it("a new (order 0) note placed by a drag gets a real order", () => {
    const notes = [note("new", 0, { createdAt: 9 }), note("a", 1), note("b", 2)];
    // Shown: new, a, b. Drag new onto b.
    // a and b already hold 1 and 2: only the new note is saved.
    expect(manualReorderChanges(notes, "new", "b")).toEqual([{ id: "new", order: 3 }]);
  });
});
