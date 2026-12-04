import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { accountOnly, deleteConfirm, pinAction, pruneSelection, selectedNotes, skippedText, tagState, toggleId } from "./bulk-select";

const note = (id: string, over: Partial<CombinedNote> = {}) => ({ id, source: "supabase", isPinned: false, title: id, content: "" , ...over }) as CombinedNote;

describe("bulk selection", () => {
  it("toggles and keeps list order", () => {
    let sel = toggleId(new Set(), "b");
    sel = toggleId(sel, "a");
    expect(selectedNotes([note("a"), note("b"), note("c")], sel).map((n) => n.id)).toEqual(["a", "b"]);
    expect(toggleId(sel, "a").has("a")).toBe(false);
  });

  it("drops notes that left the list", () => {
    expect([...pruneSelection(new Set(["a", "x"]), [note("a")])]).toEqual(["a"]);
  });

  it("pins all unless all are pinned", () => {
    expect(pinAction([note("a", { isPinned: true }), note("b")])).toEqual({ pin: true, label: "Pin" });
    expect(pinAction([note("a", { isPinned: true })])).toEqual({ pin: false, label: "Unpin" });
  });

  it("leaves local notes out of notebooks and tags", () => {
    const r = accountOnly([note("a"), note("b", { source: "redis" })]);
    expect(r.eligible.map((n) => n.id)).toEqual(["a"]);
    expect(r.skipped).toBe(1);
    expect(skippedText(1, "moved")).toMatch(/1 note saved only on this phone wasn't moved/);
    expect(skippedText(0, "tagged")).toBeNull();
  });

  it("knows whether a tag is on all, some or none", () => {
    const nt = { a: ["t"], b: [] };
    expect(tagState(["a", "b"], "t", nt)).toBe("some");
    expect(tagState(["a"], "t", nt)).toBe("all");
    expect(tagState(["b"], "t", nt)).toBe("none");
  });

  it("explains what delete does", () => {
    expect(deleteConfirm([note("a"), note("b")])).toEqual({ title: "Delete 2 notes?", message: "2 notes go to Trash, where you can restore them.", confirm: "Move to Trash" });
    const mixed = deleteConfirm([note("a"), note("l", { source: "redis" })]);
    expect(mixed.confirm).toBe("Delete");
    expect(mixed.message).toMatch(/1 note saved only on this phone is deleted for good/);
  });
});
