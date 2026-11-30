import { describe, expect, it } from "vitest";
import { noteToReadableText } from "./readable-text";

describe("noteToReadableText", () => {
  it("returns empty text for empty content", () => {
    expect(noteToReadableText("", "markdown")).toBe("");
    expect(noteToReadableText(null, "html")).toBe("");
  });

  it("keeps markdown as written, with empty-line markers as blank lines", () => {
    const md = "# Title\n\nFirst para\n\n&nbsp;\n\n- one\n- two";
    expect(noteToReadableText(md, "markdown")).toBe("# Title\n\nFirst para\n\n- one\n- two");
  });

  it("keeps &nbsp; inside fenced code in markdown", () => {
    const md = "```\n&nbsp;\n```";
    expect(noteToReadableText(md, "markdown")).toBe(md);
  });

  it("turns HTML paragraphs and breaks into lines", () => {
    expect(noteToReadableText("<p>One</p><p>Two<br>Three</p>", "html")).toBe("One\n\nTwo\nThree");
  });

  it("bullets list items and decodes entities", () => {
    const html = "<ul><li>Fish &amp; chips</li><li>It&rsquo;s&nbsp;fine</li></ul>";
    expect(noteToReadableText(html, "html")).toBe("• Fish & chips\n• It’s fine");
  });

  it("keeps escaped tags as text", () => {
    expect(noteToReadableText("<p>&lt;b&gt;not bold&lt;/b&gt;</p>", "html")).toBe("<b>not bold</b>");
  });

  it("drops script and style contents", () => {
    expect(noteToReadableText("<style>p{}</style><p>Hi</p><script>x()</script>", "html")).toBe("Hi");
  });

  it("collapses runs of blank lines and trailing spaces", () => {
    expect(noteToReadableText("<p>A   </p><p></p><p></p><p>B</p>", "html")).toBe("A\n\nB");
  });

  it("normalises CRLF in markdown", () => {
    expect(noteToReadableText("a\r\nb\r\n", "markdown")).toBe("a\nb");
  });
});
