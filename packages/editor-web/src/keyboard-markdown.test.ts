import { describe, expect, it } from "vitest";
import { looksLikeKeyboardMarkdown } from "./plugins";

describe("looksLikeKeyboardMarkdown (Gboard clipboard inserts)", () => {
  it("converts clips with Markdown structure", () => {
    for (const clip of [
      "# Shopping\nMilk",
      "- milk\n- eggs",
      "1. one\n2. two",
      "- [ ] task\n- [x] done",
      "> quoted\n> more",
      "```\ncode\n```",
      "Some **bold** text",
      "an *italic* word",
      "## Heading",
      "- a single bullet",
      "see [the site](https://example.com)",
    ]) {
      expect(looksLikeKeyboardMarkdown(clip), clip).toBe(true);
    }
  });

  it("never touches typing, autocorrect or suggestion taps", () => {
    for (const typed of [
      "a",
      "ab",
      "hello ",
      "don't",
      "Hello",
      "I'm",
      "-",
      "- ",
      "1.",
      "1. ",
      "#",
      "# ",
      "e.g.",
      "3.5",
      "well - maybe",
      "plain line\nanother plain line",
      "",
      null,
      undefined,
    ]) {
      expect(looksLikeKeyboardMarkdown(typed as string), JSON.stringify(typed)).toBe(false);
    }
  });
});
