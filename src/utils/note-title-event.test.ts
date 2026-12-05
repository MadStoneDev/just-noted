import { describe, expect, it } from "vitest";
import { withNoteTitle } from "./note-title-event";

describe("withNoteTitle", () => {
  const items = [
    { shortcode: "aaa", title: "One", noteId: "n1" },
    { shortcode: "bbb", title: "Two" },
  ];
  it("renames the item with the note's id or shortcode", () => {
    expect(withNoteTitle(items, { noteId: "n1", title: "Uno" })[0].title).toBe("Uno");
    expect(withNoteTitle(items, { shortcode: "bbb", title: "Dos" })[1].title).toBe("Dos");
  });
  it("keeps the same array when nothing changes", () => {
    expect(withNoteTitle(items, { shortcode: "zzz", title: "X" })).toBe(items);
    expect(withNoteTitle(items, { shortcode: "aaa", title: "One" })).toBe(items);
  });
});
