import { describe, expect, it } from "vitest";
import { blankEmptyLineMarkers, EMPTY_LINE_MARKER, isEmptyLineMarkerText, stripEmptyLineMarkers } from "./empty-line-marker";
import { decodeHtmlEntities, getPlainTextPreview, stripContentToText, stripHtmlToText, stripMarkdownToText } from "./html-utils";

describe("empty-line markers", () => {
  it("removes marker lines, or blanks them with keepLines", () => {
    expect(stripEmptyLineMarkers("a\n&nbsp;\nb")).toBe("a\nb");
    expect(stripEmptyLineMarkers("a\n> &nbsp;\nb", { keepLines: true })).toBe("a\n\nb");
  });
  it("leaves fenced code alone", () => {
    expect(stripEmptyLineMarkers("```\n&nbsp;\n```")).toBe("```\n&nbsp;\n```");
  });
  it("recognises the parsed marker", () => {
    expect(EMPTY_LINE_MARKER).toBe("&nbsp;");
    expect(isEmptyLineMarkerText(" ")).toBe(true);
    expect(blankEmptyLineMarkers("a\n \nb")).toBe("a\n\nb");
  });
});

describe("html-utils", () => {
  it("decodes entities once", () => {
    expect(decodeHtmlEntities("&amp;lt; &#39; &#x27; &rsquo; &nbsp;")).toBe("&lt; ' ' ’  ");
    expect(decodeHtmlEntities("&bogus;")).toBe("&bogus;");
  });
  it("strips HTML and markdown to one line of text", () => {
    expect(stripHtmlToText("<p>Hi</p><p>&lt;b&gt;</p>")).toBe("Hi <b>");
    expect(stripMarkdownToText("# Head\n- **bold** [link](x)\n&nbsp;")).toBe("Head bold link");
  });
  it("picks the stripper by format and truncates previews", () => {
    expect(stripContentToText("**x**", "markdown")).toBe("x");
    expect(stripContentToText("<b>x</b>")).toBe("x");
    expect(getPlainTextPreview("abcdef", 3, "markdown")).toBe("abc...");
    expect(getPlainTextPreview("", 3)).toBe("");
  });
});
