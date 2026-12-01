import { describe, expect, it } from "vitest";
import { Schema } from "@milkdown/prose/model";
import { EditorState, TextSelection } from "@milkdown/prose/state";
import { linkAtSelection, openableUrl, shortenUrl, unlinkTr, updateLinkTr } from "./link-at-caret";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    text: { group: "inline" },
  },
  marks: {
    link: { attrs: { href: {}, title: { default: null } }, inclusive: false },
    strong: {},
  },
});

const link = (href: string) => schema.marks.link.create({ href });
// "Read the docs now" with "the docs" linked (positions: p opens at 0, text at 1).
function sample() {
  const p = schema.nodes.paragraph.create(null, [
    schema.text("Read "),
    schema.text("the ", [link("https://example.com/docs")]),
    schema.text("docs", [link("https://example.com/docs"), schema.marks.strong.create()]),
    schema.text(" now"),
  ]);
  return schema.nodes.doc.create(null, [p]);
}
const at = (pos: number, to = pos) => {
  const doc = sample();
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos, to) });
};

describe("linkAtSelection", () => {
  it("finds the whole link around the caret, across marks", () => {
    const l = linkAtSelection(at(8));
    expect(l).toEqual({ from: 6, to: 14, href: "https://example.com/docs", text: "the docs" });
  });
  it("counts the link's start and end", () => {
    expect(linkAtSelection(at(6))?.text).toBe("the docs");
    expect(linkAtSelection(at(14))?.text).toBe("the docs");
  });
  it("null outside a link, or for a selection reaching outside it", () => {
    expect(linkAtSelection(at(2))).toBeNull();
    expect(linkAtSelection(at(16))).toBeNull();
    expect(linkAtSelection(at(3, 9))).toBeNull();
  });
});

describe("updateLinkTr / unlinkTr", () => {
  it("changes the URL", () => {
    const s = at(8);
    const next = s.apply(updateLinkTr(s, linkAtSelection(s)!, "https://new.example")!);
    const l = linkAtSelection(next.apply(next.tr.setSelection(TextSelection.create(next.doc, 8))));
    expect(l?.href).toBe("https://new.example");
    expect(l?.text).toBe("the docs");
  });
  it("changes the text too", () => {
    const s = at(8);
    const next = s.apply(updateLinkTr(s, linkAtSelection(s)!, "https://x.io", "guide")!);
    expect(next.doc.textContent).toBe("Read guide now");
    const l = linkAtSelection(next.apply(next.tr.setSelection(TextSelection.create(next.doc, 8))));
    expect(l).toMatchObject({ from: 6, to: 11, href: "https://x.io", text: "guide" });
  });
  it("refuses an empty URL", () => {
    const s = at(8);
    expect(updateLinkTr(s, linkAtSelection(s)!, "  ")).toBeNull();
  });
  it("unlinks, keeping the text", () => {
    const s = at(8);
    const next = s.apply(unlinkTr(s, linkAtSelection(s)!)!);
    expect(next.doc.textContent).toBe("Read the docs now");
    expect(linkAtSelection(next.apply(next.tr.setSelection(TextSelection.create(next.doc, 8))))).toBeNull();
  });
});

describe("shortenUrl / openableUrl", () => {
  it("shortens", () => {
    expect(shortenUrl("https://www.example.com/")).toBe("example.com");
    expect(shortenUrl("https://example.com/a/very/long/path/that/goes/on/and/on?x=1", 24)).toContain("…");
    expect(shortenUrl("https://example.com/a/very/long/path/that/goes/on/and/on?x=1", 24).length).toBe(24);
    expect(shortenUrl("mailto:me@example.com")).toBe("me@example.com");
  });
  it("opens only safe URLs", () => {
    expect(openableUrl("https://a.b")).toBe("https://a.b");
    expect(openableUrl("example.com/x")).toBe("https://example.com/x");
    expect(openableUrl("javascript:alert(1)")).toBeNull();
    expect(openableUrl("data:text/html,hi")).toBeNull();
    expect(openableUrl("mailto:a@b.c")).toBe("mailto:a@b.c");
  });
});
