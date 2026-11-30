import { describe, expect, it } from "vitest";
import { normaliseOrdering, normalizeNoteContent, sameAuthoredContent, sameNoteContent, sortNotes } from "./notes-utils";
import { note } from "./test-helpers";

const ids = (ns: { id: string }[]) => ns.map((n) => n.id);

describe("sortNotes", () => {
  it("puts the new note first, then order-0 newest first, pinned, by order, then by edit time", () => {
    const notes = [
      note({ id: "late", order: 0, createdAt: 1, updatedAt: 1 }),
      note({ id: "o2", order: 2 }),
      note({ id: "o1", order: 1 }),
      note({ id: "pin", order: 9, isPinned: true }),
      note({ id: "z-early", order: 0, createdAt: 5 }),
      note({ id: "fresh", order: 4 }),
    ];
    expect(ids(sortNotes(notes, "fresh"))).toEqual(["fresh", "z-early", "late", "pin", "o1", "o2"]);
  });

  it("falls back to updatedAt when order is missing on one side", () => {
    const notes = [note({ id: "a", order: -1, updatedAt: 1 }), note({ id: "b", order: -1, updatedAt: 2 })];
    expect(ids(sortNotes(notes))).toEqual(["b", "a"]);
  });

  it("returns a new array", () => {
    const notes = [note({ id: "a" })];
    expect(sortNotes(notes)).not.toBe(notes);
  });
});

describe("normaliseOrdering", () => {
  it("numbers notes 1..n with pinned first and new notes after pinned", () => {
    const out = normaliseOrdering([
      note({ id: "u2", order: 2 }),
      note({ id: "p1", order: 3, isPinned: true }),
      note({ id: "u-new", order: 0, createdAt: 9 }),
      note({ id: "u1", order: 1 }),
    ]);
    expect(out.map((n) => [n.id, n.order])).toEqual([
      ["p1", 1],
      ["u-new", 2],
      ["u1", 3],
      ["u2", 4],
    ]);
  });
});

describe("content equality", () => {
  it("normalizeNoteContent forgives only line endings and trailing whitespace", () => {
    expect(normalizeNoteContent("a\r\nb  \n\n")).toBe("a\nb");
    expect(normalizeNoteContent(null)).toBe("");
    expect(sameNoteContent("a\r\n", "a")).toBe(true);
    expect(sameNoteContent("  a", "a")).toBe(false);
    expect(sameNoteContent("a  \nb", "a\nb")).toBe(false);
  });

  it("sameAuthoredContent equates the same text across formats", () => {
    expect(sameAuthoredContent("<p><strong>Hi</strong> there</p>", "html", "**Hi** there", "markdown")).toBe(true);
  });

  it("sameAuthoredContent keeps a formatting-only edit as different", () => {
    expect(sameAuthoredContent("Hi there", "markdown", "**Hi** there", "markdown")).toBe(false);
  });

  it("sameAuthoredContent is false for different or empty text", () => {
    expect(sameAuthoredContent("a", "markdown", "b", "markdown")).toBe(false);
    expect(sameAuthoredContent("", "markdown", "", "markdown")).toBe(false);
  });
});
