import { describe, expect, it } from "vitest";
import { Schema } from "@milkdown/prose/model";
import { EditorState, TextSelection } from "@milkdown/prose/state";
import { insertWordsTr, spacedWords } from "./insert-text";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    code_block: { group: "block", content: "text*", marks: "", code: true },
    text: { group: "inline" },
  },
  marks: { link: { attrs: { href: {} } }, strong: {}, inlineCode: {} },
});
const p = (...c: (string | ReturnType<typeof schema.text>)[]) =>
  schema.nodes.paragraph.create(null, c.map((x) => (typeof x === "string" ? schema.text(x) : x)));
const state = (blocks: ReturnType<typeof p>[], from = 1, to = from) => {
  const doc = schema.nodes.doc.create(null, blocks);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
};
const lines = (s: EditorState) => {
  const out: string[] = [];
  s.doc.forEach((n) => void out.push(n.textContent));
  return out;
};
const apply = (s: EditorState, words: string, atCaret = true) => s.apply(insertWordsTr(s, words, atCaret)!);

describe("spacedWords", () => {
  it("spaces the words from the text around them, not from punctuation or line edges", () => {
    expect(spacedWords("hi", "", "")).toBe("hi");
    expect(spacedWords("hi", "a", "b")).toBe(" hi ");
    expect(spacedWords("hi", " ", " ")).toBe("hi");
    expect(spacedWords("hi", "(", ")")).toBe("hi");
    expect(spacedWords("hi", ".", ",")).toBe(" hi");
  });
});

describe("insertWordsTr", () => {
  it("goes in at the caret, which ends up after the words", () => {
    const s = apply(state([p("Buy today")], 4), "milk and eggs");
    expect(lines(s)).toEqual(["Buy milk and eggs today"]);
    expect(s.doc.textBetween(0, s.selection.from)).toBe("Buy milk and eggs");
  });
  it("keeps selected text: the words go after it", () => {
    expect(lines(apply(state([p("Buy milk today")], 5, 9), "and eggs"))).toEqual(["Buy milk and eggs today"]);
  });
  it("no caret: the end of the note, on its own line", () => {
    expect(lines(apply(state([p("One"), p("Two")], 2), "Three", false))).toEqual(["One", "Two", "Three"]);
  });
  it("no caret: uses an empty last line", () => {
    const s = apply(state([p("One"), p()], 2), "Two", false);
    expect(lines(s)).toEqual(["One", "Two"]);
    expect(s.selection.from).toBe(s.doc.content.size - 1);
  });
  it("is plain text: Markdown characters stay as spoken, line breaks become spaces", () => {
    expect(lines(apply(state([p()]), "# not\na **heading**"))).toEqual(["# not a **heading**"]);
  });
  it("carries bold on, but never a link or inline code", () => {
    const s = apply(state([p(schema.text("ab", [schema.marks.strong.create(), schema.marks.link.create({ href: "x" })]))], 3), "c");
    expect(s.doc.firstChild!.lastChild!.marks.map((m) => m.type.name)).toEqual(["strong"]);
  });
  it("works inside a code block", () => {
    const doc = schema.nodes.doc.create(null, [schema.nodes.code_block.create(null, schema.text("let a"))]);
    const s = EditorState.create({ doc, selection: TextSelection.create(doc, 6) });
    expect(lines(apply(s, "equals one"))).toEqual(["let a equals one"]);
  });
  it("nothing said: nothing to insert", () => {
    expect(insertWordsTr(state([p("x")]), "  \n ", true)).toBeNull();
  });
});
