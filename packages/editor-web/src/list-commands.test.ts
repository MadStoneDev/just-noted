import { describe, expect, it } from "vitest";
import { Schema, type Node as ProseNode } from "@milkdown/prose/model";
import { EditorState, TextSelection, type Command } from "@milkdown/prose/state";
import {
  canIndentList,
  canOutdentList,
  tasksToPlainText,
  joinParagraphOntoListAbove,
  splitTaskItemUnchecked,
  toggleTaskAtCursor,
  unwrapListItemBackward,
} from "./list-commands";

// The node names and attributes Milkdown's commonmark + GFM presets use.
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    code_block: { group: "block", content: "text*", code: true },
    blockquote: { group: "block", content: "block+" },
    bullet_list: { group: "block", content: "list_item+", attrs: { spread: { default: false } } },
    ordered_list: { group: "block", content: "list_item+", attrs: { order: { default: 1 }, spread: { default: false } } },
    list_item: {
      content: "paragraph block*",
      defining: true,
      attrs: { label: { default: "•" }, listType: { default: "bullet" }, spread: { default: true }, checked: { default: null } },
    },
    text: { group: "inline" },
  },
});

const n = schema.nodes;
const p = (t = "") => n.paragraph.create(null, t ? schema.text(t) : undefined);
const li = (text: string, ...rest: ProseNode[]) => n.list_item.create(null, [p(text), ...rest]);
const task = (checked: boolean, text: string, ...rest: ProseNode[]) => n.list_item.create({ checked }, [p(text), ...rest]);
const ul = (...items: ProseNode[]) => n.bullet_list.create(null, items);
const ol = (order: number, ...items: ProseNode[]) => n.ordered_list.create({ order }, items);
const doc = (...blocks: ProseNode[]) => n.doc.create(null, blocks);

/** Compact text form: lists as "- ", "1. ", "[x] ", nesting by two spaces. */
function show(node: ProseNode, indent = ""): string {
  const out: string[] = [];
  node.forEach((child) => {
    if (child.type.name === "paragraph") out.push(`${indent}${child.textContent}`);
    else if (child.type.name === "blockquote") out.push(...show(child).split("\n").map((l) => `${indent}> ${l}`));
    else if (child.type.name === "bullet_list" || child.type.name === "ordered_list") {
      let num = Number(child.attrs.order ?? 1);
      child.forEach((item) => {
        const box = item.attrs.checked == null ? "" : item.attrs.checked ? "[x] " : "[ ] ";
        const marker = child.type.name === "ordered_list" ? `${num++}. ` : "- ";
        const [first, ...rest] = show(item, `${indent}  `).split("\n");
        out.push(`${indent}${marker}${box}${first.trimStart()}`, ...rest);
      });
      out.push(`${indent}~`); // end of list (two lists in a row stay visible)
    }
  });
  return out.join("\n");
}

/** The position just inside the textblock holding `text` (+ offset). */
function posOf(d: ProseNode, text: string, offset = 0): number {
  let found = -1;
  d.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isTextblock && node.textContent === text) {
      found = pos + 1 + offset;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`no textblock "${text}"`);
  return found;
}

function stateAt(d: ProseNode, text: string, offset = 0) {
  return EditorState.create({ doc: d, selection: TextSelection.create(d, posOf(d, text, offset)) });
}

function run(cmd: Command, state: EditorState): { ok: boolean; state: EditorState } {
  let next = state;
  const ok = cmd(state, (tr) => (next = state.apply(tr)));
  return { ok, state: next };
}

const caretText = (s: EditorState) => `${s.selection.$from.parent.textContent}@${s.selection.$from.parentOffset}`;

describe("Enter in a ticked task (splitTaskItemUnchecked)", () => {
  it("the new item below starts unticked", () => {
    const { ok, state } = run(splitTaskItemUnchecked, stateAt(doc(ul(task(true, "buy milk"))), "buy milk", 8));
    expect(ok).toBe(true);
    expect(show(state.doc)).toBe("- [x] buy milk\n- [ ] \n~");
    expect(caretText(state)).toBe("@0");
  });

  it("splitting mid-line: the text that moves down is a new, unticked task", () => {
    const { state } = run(splitTaskItemUnchecked, stateAt(doc(ul(task(true, "buy milk"))), "buy milk", 4));
    expect(show(state.doc)).toBe("- [x] buy \n- [ ] milk\n~");
  });

  it("at the start of a ticked line, the empty item above is unticked and the line stays ticked", () => {
    const { state } = run(splitTaskItemUnchecked, stateAt(doc(ul(task(true, "buy milk"))), "buy milk", 0));
    expect(show(state.doc)).toBe("- [ ] \n- [x] buy milk\n~");
    expect(caretText(state)).toBe("buy milk@0");
  });

  it("works in a nested ticked task", () => {
    const d = doc(ul(task(false, "groceries", ul(task(true, "milk")))));
    const { state } = run(splitTaskItemUnchecked, stateAt(d, "milk", 4));
    expect(show(state.doc)).toBe("- [ ] groceries\n  - [x] milk\n  - [ ] \n  ~\n~");
  });

  it("leaves unticked tasks, plain bullets and empty ticked items to the default Enter", () => {
    expect(run(splitTaskItemUnchecked, stateAt(doc(ul(task(false, "a"))), "a", 1)).ok).toBe(false);
    expect(run(splitTaskItemUnchecked, stateAt(doc(ul(li("a"))), "a", 1)).ok).toBe(false);
    expect(run(splitTaskItemUnchecked, stateAt(doc(p("a")), "a", 1)).ok).toBe(false);
    // An empty ticked item at the top level: Enter lifts it out (Milkdown's).
    expect(run(splitTaskItemUnchecked, stateAt(doc(ul(task(true, "a"), task(true, ""))), "", 0)).ok).toBe(false);
  });
});

describe("Mod-Enter (toggleTaskAtCursor)", () => {
  it("ticks and unticks the task at the caret, anywhere in its line", () => {
    const d = doc(ul(task(false, "one"), task(false, "two")));
    let { ok, state } = run(toggleTaskAtCursor(), stateAt(d, "two", 1));
    expect(ok).toBe(true);
    expect(show(state.doc)).toBe("- [ ] one\n- [x] two\n~");
    ({ state } = run(toggleTaskAtCursor(), state));
    expect(show(state.doc)).toBe("- [ ] one\n- [ ] two\n~");
  });

  it("toggles the innermost task, and reports the change", () => {
    const d = doc(ul(task(false, "parent", ul(task(false, "child")))));
    const seen: [number, boolean][] = [];
    const { state } = run(toggleTaskAtCursor((_tr, pos, checked) => seen.push([pos, checked])), stateAt(d, "child", 2));
    expect(show(state.doc)).toBe("- [ ] parent\n  - [x] child\n  ~\n~");
    expect(seen.length).toBe(1);
    expect(seen[0][1]).toBe(true);
  });

  it("does nothing outside a task (the key falls through)", () => {
    expect(run(toggleTaskAtCursor(), stateAt(doc(ul(li("plain"))), "plain")).ok).toBe(false);
    expect(run(toggleTaskAtCursor(), stateAt(doc(p("text")), "text")).ok).toBe(false);
  });
});

describe("Backspace at the start of a list item: two steps", () => {
  const backspace = (s: EditorState) => {
    const a = run(unwrapListItemBackward, s);
    if (a.ok) return a;
    return run(joinParagraphOntoListAbove, s);
  };

  it("first removes the bullet (text stays in place), then joins onto the line above", () => {
    let { ok, state } = backspace(stateAt(doc(ul(li("one"), li("two"), li("three"))), "two"));
    expect(ok).toBe(true);
    expect(show(state.doc)).toBe("- one\n~\ntwo\n- three\n~");
    expect(caretText(state)).toBe("two@0");
    ({ ok, state } = backspace(state));
    expect(ok).toBe(true);
    expect(show(state.doc)).toBe("- onetwo\n- three\n~");
    expect(caretText(state)).toBe("onetwo@3");
  });

  it("the first item of a list, and the only item", () => {
    expect(show(backspace(stateAt(doc(ul(li("one"), li("two"))), "one")).state.doc)).toBe("one\n- two\n~");
    const only = backspace(stateAt(doc(p("intro"), ul(li("solo"))), "solo"));
    expect(show(only.state.doc)).toBe("intro\nsolo");
    // …and then onto "intro" with the default join (not a list above).
    expect(run(joinParagraphOntoListAbove, only.state).ok).toBe(false);
  });

  it("the last item", () => {
    expect(show(backspace(stateAt(doc(ul(li("one"), li("two"))), "two")).state.doc)).toBe("- one\n~\ntwo");
  });

  it("removes a task's checkbox, ticked or not", () => {
    const d = doc(ul(task(false, "a"), task(true, "b"), task(false, "c")));
    const { state } = backspace(stateAt(d, "b"));
    expect(show(state.doc)).toBe("- [ ] a\n~\nb\n- [ ] c\n~");
    expect(show(backspace(state).state.doc)).toBe("- [ ] ab\n- [ ] c\n~");
  });

  it("a numbered list: the items after it keep their numbers", () => {
    const d = doc(ol(1, li("one"), li("two"), li("three"), li("four")));
    const { state } = backspace(stateAt(d, "two"));
    expect(show(state.doc)).toBe("1. one\n~\ntwo\n2. three\n3. four\n~");
    // Starting from 5: 5. 6. 7. → 5. text 6.
    const e = backspace(stateAt(doc(ol(5, li("a"), li("b"), li("c"))), "b")).state;
    expect(show(e.doc)).toBe("5. a\n~\nb\n6. c\n~");
  });

  it("a nested item: its text stays inside the parent item", () => {
    const d = doc(ul(li("parent", ul(li("x"), li("y"), li("z"))), li("next")));
    let { state } = backspace(stateAt(d, "y"));
    expect(show(state.doc)).toBe("- parent\n  - x\n  ~\n  y\n  - z\n  ~\n- next\n~");
    ({ state } = backspace(state));
    expect(show(state.doc)).toBe("- parent\n  - xy\n  - z\n  ~\n- next\n~");
  });

  it("an item's own sub-items follow its text, joining the rest of the list", () => {
    const d = doc(ul(li("a"), li("b", ul(li("b1"))), li("c")));
    const { state } = backspace(stateAt(d, "b"));
    expect(show(state.doc)).toBe("- a\n~\nb\n- b1\n- c\n~");
  });

  it("an empty bullet becomes an empty line, then goes", () => {
    let { state } = backspace(stateAt(doc(ul(li("one"), li(""))), ""));
    expect(show(state.doc)).toBe("- one\n~\n");
    ({ state } = backspace(state));
    expect(show(state.doc)).toBe("- one\n~");
    expect(caretText(state)).toBe("one@3");
  });

  it("in a blockquote, the text stays in the quote", () => {
    const d = doc(n.blockquote.create(null, [ul(li("a"), li("b"))]));
    expect(show(backspace(stateAt(d, "b")).state.doc)).toBe("> - a\n> ~\n> b");
  });

  it("only at the very start of an item's first line", () => {
    expect(run(unwrapListItemBackward, stateAt(doc(ul(li("one"))), "one", 1)).ok).toBe(false);
    const second = doc(ul(n.list_item.create(null, [p("first"), p("second")])));
    expect(run(unwrapListItemBackward, stateAt(second, "second")).ok).toBe(false);
    expect(run(joinParagraphOntoListAbove, stateAt(second, "second")).ok).toBe(false);
    const ranged = EditorState.create({ doc: doc(ul(li("one"))), selection: TextSelection.create(doc(ul(li("one"))), 3, 5) });
    expect(run(unwrapListItemBackward, ranged).ok).toBe(false);
    expect(run(joinParagraphOntoListAbove, stateAt(doc(p("a"), p("b")), "b")).ok).toBe(false);
  });
});

describe("Checklist off (tasksToPlainText)", () => {
  it("a task becomes a plain line, not a bullet", () => {
    const { ok, state } = run(tasksToPlainText, stateAt(doc(ul(task(false, "one"), task(true, "two"), task(false, "three"))), "two", 1));
    expect(ok).toBe(true);
    expect(show(state.doc)).toBe("- [ ] one\n~\ntwo\n- [ ] three\n~");
    expect(caretText(state)).toBe("two@1");
  });

  it("every selected task becomes a plain line", () => {
    const d = doc(ul(task(false, "a"), task(true, "b"), task(false, "c")));
    const sel = TextSelection.create(d, posOf(d, "a"), posOf(d, "c", 1));
    const { state } = run(tasksToPlainText, EditorState.create({ doc: d, selection: sel }));
    expect(show(state.doc)).toBe("a\nb\nc");
  });

  it("a nested task's text stays inside its parent item", () => {
    const d = doc(ul(task(false, "parent", ul(task(false, "child")))));
    const { state } = run(tasksToPlainText, stateAt(d, "child"));
    expect(show(state.doc)).toBe("- [ ] parent\n  child\n~");
  });

  it("does nothing to plain bullets or paragraphs", () => {
    expect(run(tasksToPlainText, stateAt(doc(ul(li("plain"))), "plain")).ok).toBe(false);
    expect(run(tasksToPlainText, stateAt(doc(p("text")), "text")).ok).toBe(false);
  });
});

describe("Indent / outdent availability", () => {
  it("indent: not on the first item of a list, nor outside a list", () => {
    const d = doc(p("para"), ul(li("first"), li("second")));
    expect(canIndentList(stateAt(d, "first"))).toBe(false);
    expect(canIndentList(stateAt(d, "second"))).toBe(true);
    expect(canIndentList(stateAt(d, "para"))).toBe(false);
  });

  it("outdent: in any list item, never in a plain paragraph", () => {
    const d = doc(p("para"), ul(li("first", ul(li("nested")))));
    expect(canOutdentList(stateAt(d, "first"))).toBe(true);
    expect(canOutdentList(stateAt(d, "nested"))).toBe(true);
    expect(canOutdentList(stateAt(d, "para"))).toBe(false);
  });
});
