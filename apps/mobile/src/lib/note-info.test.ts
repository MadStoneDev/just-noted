import { describe, expect, it } from "vitest";
import { exportNote, noteInfo, versionSnippet } from "./note-info";

const n = { title: "Shopping", content: "# List\n\n- **milk** and eggs\n- bread", contentFormat: "markdown" as const, createdAt: Date.UTC(2026, 0, 2), updatedAt: Date.UTC(2026, 10, 30) };

describe("noteInfo", () => {
  it("counts words and characters on the readable text", () => {
    const i = noteInfo(n);
    expect(i.words).toBe(5);
    expect(i.characters).toBeGreaterThan(20);
    expect(i.charactersNoSpaces).toBeLessThan(i.characters);
    expect(i.created).toBeTruthy();
  });
  it("an empty note", () => {
    expect(noteInfo({ ...n, content: "" }).words).toBe(0);
  });
});

describe("exportNote", () => {
  it("Markdown keeps the syntax, with the title as a heading", () => {
    expect(exportNote(n, "markdown").message).toBe("# Shopping\n\n# List\n\n- **milk** and eggs\n- bread");
  });
  it("text drops the syntax", () => {
    const t = exportNote(n, "text").message;
    expect(t.startsWith("Shopping\n\n")).toBe(true);
    expect(t).not.toContain("**");
  });
  it("untitled", () => {
    expect(exportNote({ ...n, title: "" }, "text").title).toBe("Untitled");
  });
});

describe("versionSnippet", () => {
  it("one line, capped", () => {
    expect(versionSnippet({ content: "a\n\nb", contentFormat: "markdown" })).toBe("a b");
    expect(versionSnippet({ content: "x".repeat(300), contentFormat: "markdown" }, 10)).toHaveLength(10);
  });
});
