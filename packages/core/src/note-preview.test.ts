import { describe, expect, it } from "vitest";
import { markdownToPlainText, notePreview } from "./note-preview";

const md = (s: string) => notePreview(s, { format: "markdown" });

describe("notePreview: markdown", () => {
  it("bold", () => {
    expect(md("A **bold** word and __another__")).toBe("A bold word and another");
    expect(md("**bold with *nested* italics**")).toBe("bold with nested italics");
    expect(md("***both***")).toBe("both");
    expect(md("**unclosed")).toBe("unclosed");
  });

  it("italics", () => {
    expect(md("An *italic* and _another_ one")).toBe("An italic and another one");
    expect(md("snake_case_name stays")).toBe("snake_case_name stays");
    expect(md("2 * 3 = 6")).toBe("2 * 3 = 6");
  });

  it("escapes", () => {
    expect(md("1\\. not a list, \\*not italic\\*, a \\_ and \\\\")).toBe("1. not a list, *not italic*, a _ and \\");
    expect(md("\\# not a heading")).toBe("# not a heading");
    expect(md("\\[not a link\\](x)")).toBe("[not a link](x)");
    // Milkdown's hard break: a backslash at the end of the line.
    expect(md("first line\\\nsecond line")).toBe("first line second line");
  });

  it("entities", () => {
    expect(md("Fish &amp; chips &lt;3 &rsquo; &#39;")).toBe("Fish & chips <3 ’ '");
    expect(md("&amp;lt;b&amp;gt;")).toBe("&lt;b&gt;");
  });

  it("links and images", () => {
    expect(md("See [the docs](https://x.y/a_(b)) now")).toBe("See the docs now");
    expect(md("![a cat](cat.png) <https://example.com>")).toBe("a cat https://example.com");
    expect(md("[ref link][1]\n\n[1]: https://x.y")).toBe("ref link");
  });

  it("lists", () => {
    expect(md("- one\n* two\n+ three")).toBe("one · two · three");
    expect(md("1. first\n2) second\n   - nested **bold**")).toBe("first · second · nested bold");
  });

  it("task items", () => {
    expect(md("- [ ] todo\n- [x] done\n  * [X] nested done\n1. [ ] numbered")).toBe("todo · done · nested done · numbered");
  });

  it("headings, quotes and rules", () => {
    expect(md("# Title\n## Sub ##\n> quoted\n> > deeper\n\n---\n***\nafter")).toBe("Title · Sub · quoted deeper · after");
    expect(md("Setext\n======")).toBe("Setext");
  });

  it("code", () => {
    expect(md("Run `npm **test**` now")).toBe("Run npm **test** now");
    expect(md("``a ` b``")).toBe("a ` b");
    expect(md("```ts\nconst a = 1;\n```\nafter")).toBe("const a = 1; · after");
    expect(md("~~~\n&nbsp;\n~~~")).toBe("&nbsp;");
  });

  it("the empty-line marker", () => {
    expect(md("a\n&nbsp;\nb")).toBe("a · b");
    expect(md("- item\n\n  &nbsp;\n> &nbsp;\nend")).toBe("item · end");
    expect(md("&nbsp;")).toBe("");
  });

  it("strike, highlight, tables and inline HTML", () => {
    expect(md("~~gone~~ ==marked== <u>under</u><br />next")).toBe("gone marked under next");
    expect(md("| a | b |\n|---|:-:|\n| 1 | 2 |")).toBe("a b · 1 2");
  });

  it("keeps line structure before flattening", () => {
    expect(markdownToPlainText("# H\n- **x**")).toBe("H\nx");
  });
});

describe("notePreview: blocks and the title", () => {
  it("separates headings, list items and paragraphs with a dot; a paragraph's lines stay together", () => {
    expect(md("## Wins\n\n- Sent the first draft\n- Booked flights")).toBe("Wins · Sent the first draft · Booked flights");
    expect(md("One line\nwrapped on to two\n\nNext paragraph")).toBe("One line wrapped on to two · Next paragraph");
    expect(md("Intro\n- item")).toBe("Intro · item");
  });
  it("leaves out a first heading that repeats the title", () => {
    const lisbon = "# Lisbon in May\n\nSeven days, no rush.\n\n## Places\n\n- **Alfama**: get lost";
    expect(notePreview(lisbon, { format: "markdown", title: "Lisbon in May" })).toBe("Seven days, no rush. · Places · Alfama: get lost");
    expect(notePreview(lisbon, { format: "markdown", title: "  lisbon in may " })).toBe("Seven days, no rush. · Places · Alfama: get lost");
    expect(notePreview("Lisbon in May\n===\n\nSeven days", { format: "markdown", title: "Lisbon in May" })).toBe("Seven days");
  });
  it("keeps a first heading that differs, a matching heading further down, and a matching plain line", () => {
    expect(notePreview("# Lisbon\n\nx", { format: "markdown", title: "Lisbon in May" })).toBe("Lisbon · x");
    expect(notePreview("x\n\n# T", { format: "markdown", title: "T" })).toBe("x · T");
    expect(notePreview("T\n\nx", { format: "markdown", title: "T" })).toBe("T · x");
    expect(notePreview("# T", { format: "markdown" })).toBe("T");
  });
  it("HTML notes: the same blocks and title rule; a <br> stays in its paragraph", () => {
    expect(notePreview("<h1>T</h1><p>a<br>b</p><ul><li>one</li><li>two</li></ul>", { format: "html", title: "T" })).toBe("a b · one · two");
  });
  it("never ends on a separator when cut", () => {
    expect(notePreview("- abc\n- def", { format: "markdown", maxLength: 6 })).toBe("abc…");
  });
});

describe("notePreview: format and length", () => {
  it("HTML notes", () => {
    expect(notePreview("<p>Hi <strong>there</strong></p><p>&lt;b&gt;</p>", { format: "html" })).toBe("Hi there · <b>");
  });
  it("an HTML-labelled note without tags is read as markdown", () => {
    expect(notePreview("**old** note", { format: "html" })).toBe("old note");
  });
  it("without a format, the content decides", () => {
    expect(notePreview("<p>x</p>")).toBe("x");
    expect(notePreview("_x_")).toBe("x");
  });
  it("markdown with an inline tag stays markdown", () => {
    expect(notePreview("**a**<br />b", { format: "markdown" })).toBe("a b");
  });
  it("truncates with an ellipsis, never splitting an emoji", () => {
    expect(notePreview("abcdef", { maxLength: 3 })).toBe("abc…");
    expect(notePreview("ab😀cd", { maxLength: 3 })).toBe("ab…");
    expect(notePreview("", { maxLength: 3 })).toBe("");
    expect(notePreview(null)).toBe("");
  });
});
