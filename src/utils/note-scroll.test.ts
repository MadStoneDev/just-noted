// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { NOTE_SCROLL_MAX, readNoteScroll, writeNoteScroll } from "./note-scroll";

describe("note scroll memory", () => {
  beforeEach(() => localStorage.clear());

  it("remembers per note, and forgets the top", () => {
    writeNoteScroll("a", 420);
    writeNoteScroll("b", 10);
    expect(readNoteScroll("a")).toBe(420);
    expect(readNoteScroll("b")).toBe(10);
    writeNoteScroll("a", 0);
    expect(readNoteScroll("a")).toBeNull();
  });

  it("keeps only the most recent notes", () => {
    for (let i = 0; i < NOTE_SCROLL_MAX + 5; i++) writeNoteScroll(`n${i}`, 100, i);
    expect(readNoteScroll("n0")).toBeNull();
    expect(readNoteScroll(`n${NOTE_SCROLL_MAX + 4}`)).toBe(100);
  });

  it("survives bad storage", () => {
    localStorage.setItem("jn_note_scroll", "not json");
    expect(readNoteScroll("a")).toBeNull();
    writeNoteScroll("a", 5);
    expect(readNoteScroll("a")).toBe(5);
  });
});
