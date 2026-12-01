import { describe, expect, it } from "vitest";
import { Schema } from "@milkdown/prose/model";
import { EditorState, TextSelection } from "@milkdown/prose/state";
import { capsHintKey, capsLockHintPlugin, capsVerdict, hasLowercaseLetter } from "./caps-hint";

describe("capsVerdict", () => {
  it("3 capitals before any lowercase letter", () => {
    expect(capsVerdict("HEL")).toBe("caps");
    expect(capsVerdict("H E-L")).toBe("caps");
    expect(capsVerdict("He")).toBe("lower");
    expect(capsVerdict("HE")).toBe("wait");
    expect(capsVerdict("12 !")).toBe("wait");
    expect(capsVerdict("ÉTÉ")).toBe("caps");
  });
  it("hasLowercaseLetter", () => {
    expect(hasLowercaseLetter("ABC")).toBe(false);
    expect(hasLowercaseLetter("ABc")).toBe(true);
    expect(hasLowercaseLetter("123")).toBe(false);
  });
});

// A plugin test without a DOM: drive the plugin's state + view update by hand.
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    text: { group: "inline" },
    hardbreak: { group: "inline", inline: true },
  },
});

function harness() {
  const calls: boolean[] = [];
  const plugin = capsLockHintPlugin((v) => calls.push(v));
  let state = EditorState.create({ schema, plugins: [plugin] });
  const view = { state } as unknown as { state: EditorState };
  const pv = plugin.spec.view!(view as never);
  const apply = (fn: (s: EditorState) => ReturnType<EditorState["tr"]["insertText"]>) => {
    const prev = state;
    state = state.apply(fn(state));
    view.state = state;
    pv.update!(view as never, prev);
  };
  const type = (t: string) => {
    for (const ch of t) apply((s) => s.tr.insertText(ch));
  };
  const softBreak = () => apply((s) => s.tr.replaceSelectionWith(schema.nodes.hardbreak.create()));
  return { calls, type, softBreak, get state() { return state; }, apply };
}

describe("caps lock hint plugin", () => {
  it("shows after a soft break followed by 3 capitals, once", () => {
    const h = harness();
    h.type("Hello");
    h.softBreak();
    h.type("WOR");
    expect(h.calls).toEqual([true]);
    h.type("LD");
    expect(h.calls).toEqual([true]);
  });

  it("hides at once on a lowercase letter", () => {
    const h = harness();
    h.softBreak();
    h.type("ABC");
    h.type("d");
    expect(h.calls).toEqual([true, false]);
  });

  it("not without a soft break, and not when a lowercase letter comes first", () => {
    const h = harness();
    h.type("NASA");
    expect(h.calls).toEqual([]);
    h.softBreak();
    h.type("Hi THERE");
    expect(h.calls).toEqual([]);
  });

  it("re-arms on the next soft break only", () => {
    const h = harness();
    h.softBreak();
    h.type("ABCd");
    h.type("XYZ");
    expect(h.calls).toEqual([true, false]);
    h.softBreak();
    h.type("QRS");
    expect(h.calls).toEqual([true, false, true]);
  });

  it("a new paragraph stops watching", () => {
    const h = harness();
    h.softBreak();
    h.apply((s) => {
      const tr = s.tr.split(s.selection.from);
      return tr.setSelection(TextSelection.near(tr.doc.resolve(tr.selection.from)));
    });
    h.type("ABC");
    expect(h.calls).toEqual([]);
    expect(capsHintKey.getState(h.state)).toBeTruthy();
  });
});
