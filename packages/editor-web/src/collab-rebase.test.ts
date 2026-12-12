import { describe, expect, it } from "vitest";
import { Schema, type Node } from "@milkdown/prose/model";
import { Transform } from "@milkdown/prose/transform";
import { diffSteps, rebaseLocalEdits } from "./collab-rebase";

// The shapes that matter: paragraphs, and lists whose items carry `checked` (tasks).
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    bullet_list: { group: "block", content: "list_item+" },
    list_item: { content: "paragraph block*", attrs: { checked: { default: null } } },
    text: {},
  },
});
const p = (t: string) => schema.node("paragraph", null, t ? [schema.text(t)] : []);
const task = (t: string, checked = false) => schema.node("list_item", { checked }, [p(t)]);
const list = (...items: Node[]) => schema.node("bullet_list", null, items);
const doc = (...blocks: Node[]) => schema.node("doc", null, blocks);
const tasks = (d: Node) => {
  const out: string[] = [];
  d.descendants((n) => {
    if (n.type.name === "list_item") out.push(`${n.textContent}:${n.attrs.checked ? "x" : " "}`);
  });
  return out;
};

/** Position of the n-th task item. */
function taskPos(d: Node, nth: number): number {
  let found = -1;
  let i = 0;
  d.descendants((n, pos) => {
    if (n.type.name === "list_item") {
      if (i === nth) found = pos;
      i++;
    }
    return found < 0;
  });
  return found;
}
/** Tick the n-th task the way the editor does (setNodeMarkup). */
function tick(tr: Transform, nth: number): Transform {
  const pos = taskPos(tr.doc, nth);
  const node = tr.doc.nodeAt(pos)!;
  return tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: !node.attrs.checked });
}

const start = doc(p("Shopping"), list(task("eggs"), task("milk"), task("bread"), task("tea")), p("End"));

describe("diffSteps", () => {
  it("turns one version into the other", () => {
    const target = doc(p("Peer line"), p("Shopping"), list(task("eggs"), task("milk!"), task("bread", true), task("tea")), p("End."));
    const steps = diffSteps(start, target)!;
    const tr = new Transform(start);
    for (const s of steps) tr.step(s);
    expect(tr.doc.eq(target)).toBe(true);
    // Several small changes, not one replacement of everything.
    expect(steps.length).toBeGreaterThan(1);
  });
  it("is empty for the same document", () => {
    expect(diffSteps(start, start)).toEqual([]);
  });
});

describe("rebaseLocalEdits: edits made while the note reconnected", () => {
  it("a tick lands on a doc a peer changed meanwhile (resume bug)", () => {
    const local = tick(new Transform(start), 1);
    const target = doc(p("Peer line"), ...children(start));
    const r = rebaseLocalEdits(start, local.doc, local.steps, target)!;
    expect(r.dropped).toBe(0);
    expect(r.doc.firstChild!.textContent).toBe("Peer line");
    expect(tasks(r.doc)).toEqual(["eggs: ", "milk:x", "bread: ", "tea: "]);
  });

  it("ticks, unticks and typing in several places all land next to peers' edits elsewhere", () => {
    const tr = tick(tick(tick(new Transform(start), 0), 3), 0); // eggs ticked and unticked, tea ticked
    const at = taskPos(tr.doc, 1) + 1 + 1 + "milk".length;
    tr.insert(at, schema.text(" (oat)"));
    // Meanwhile the peer edited bread's text and added a line at the end.
    const target = doc(p("Shopping"), list(task("eggs"), task("milk"), task("brown bread"), task("tea")), p("End"), p("Later"));
    const r = rebaseLocalEdits(start, tr.doc, tr.steps, target)!;
    expect(r.dropped).toBe(0);
    expect(tasks(r.doc)).toEqual(["eggs: ", "milk (oat): ", "brown bread: ", "tea:x"]);
    expect(r.doc.lastChild!.textContent).toBe("Later");
  });

  it("a tick on an item the peer edited keeps both", () => {
    const local = tick(new Transform(start), 2);
    const target = doc(p("Shopping"), list(task("eggs"), task("milk"), task("rye bread"), task("tea")), p("End"));
    const r = rebaseLocalEdits(start, local.doc, local.steps, target)!;
    expect(tasks(r.doc)).toEqual(["eggs: ", "milk: ", "rye bread:x", "tea: "]);
  });

  it("the doc didn't move on: just the local edits", () => {
    const local = tick(new Transform(start), 3);
    const r = rebaseLocalEdits(start, local.doc, local.steps, start)!;
    expect(r.doc.eq(local.doc)).toBe(true);
  });

  it("a tick on an item the peer deleted is the one thing left out", () => {
    const tr = tick(tick(new Transform(start), 2), 0);
    const target = doc(p("Shopping"), list(task("eggs"), task("milk"), task("tea")), p("End"));
    const r = rebaseLocalEdits(start, tr.doc, tr.steps, target)!;
    expect(r.dropped).toBe(1);
    expect(tasks(r.doc)).toEqual(["eggs:x", "milk: ", "tea: "]);
  });

  it("refuses steps that don't come from `start`", () => {
    const other = tick(new Transform(doc(list(task("x")))), 0);
    expect(rebaseLocalEdits(start, other.doc, other.steps, start)).toBeNull();
  });
});

function children(d: Node): Node[] {
  const out: Node[] = [];
  d.forEach((n) => out.push(n));
  return out;
}
