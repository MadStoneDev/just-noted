// Edits made while a live note wasn't yet bound to its shared doc (the editor
// had just (re)loaded it: opening the note, coming back to the app after
// Android killed the WebView, a retried load) are merged into the doc, never
// dropped.
//
// The editor opened the note's text (`start`) and recorded every step typed
// or ticked since. The shared doc may have moved on from `start` meanwhile
// (peers edited while this phone wasn't watching). The steps are rebased over
// what changed between `start` and the doc, as ProseMirror's own collab
// module rebases unconfirmed steps: undo them, apply the doc's changes, redo
// each one mapped through. A step whose place the doc changed under it can't
// be redone and is left out; everything else lands.
//
// The doc's changes are found as a diff of the two trees, kept as fine as
// the structure allows (changed runs of blocks, recursing into blocks of the
// same kind, characters inside text blocks), so that edits in different
// places never collide: ticking task 2 while a peer edited task 9's text.

import { Fragment, Slice, type Node } from "@milkdown/prose/model";
import { ReplaceStep, Transform, type Step } from "@milkdown/prose/transform";

type Mirrorable = { setMirror(n: number, m: number): void };

/** A replacement in `a`'s coordinates. */
interface Change {
  from: number;
  to: number;
  slice: Slice;
}

/** Children of a fragment as an array. */
function children(f: Fragment): Node[] {
  const out: Node[] = [];
  f.forEach((n) => out.push(n));
  return out;
}

/** Longest common subsequence of equal nodes: pairs of indexes, in order. */
function lcs(a: Node[], b: Node[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const t: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i].eq(b[j]) ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i].eq(b[j])) pairs.push([i++, j++]);
    else if (t[i + 1][j] >= t[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Changes turning the inline content of a text block `a` (content starting at `pos`) into `b`'s. */
function inlineChanges(a: Fragment, b: Fragment, pos: number, out: Change[]): void {
  const start = a.findDiffStart(b);
  if (start == null) return;
  const end = a.findDiffEnd(b);
  if (!end) return;
  let { a: endA, b: endB } = end;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  out.push({ from: pos + start, to: pos + endA, slice: new Slice(b.cut(start, endB), 0, 0) });
}

/** Changes turning fragment `a` (its content starting at `pos`) into `b`. */
function blockChanges(a: Fragment, b: Fragment, pos: number, out: Change[]): void {
  const ca = children(a);
  const cb = children(b);
  const offA: number[] = [];
  let p = pos;
  for (const n of ca) {
    offA.push(p);
    p += n.nodeSize;
  }
  offA.push(p);
  const pairs = [...lcs(ca, cb), [ca.length, cb.length] as [number, number]];
  let i = 0;
  let j = 0;
  for (const [pi, pj] of pairs) {
    // A changed run: a[i..pi) became b[j..pj).
    if (pi > i || pj > j) {
      const runA = ca.slice(i, pi);
      const runB = cb.slice(j, pj);
      if (runA.length === runB.length && runA.every((n, k) => n.sameMarkup(runB[k]))) {
        // Same blocks, different insides: look inside each.
        runA.forEach((n, k) => {
          const inner = offA[i + k] + 1;
          if (n.isTextblock) inlineChanges(n.content, runB[k].content, inner, out);
          else blockChanges(n.content, runB[k].content, inner, out);
        });
      } else {
        out.push({ from: offA[i], to: offA[pi], slice: new Slice(Fragment.fromArray(runB), 0, 0) });
      }
    }
    i = pi + 1;
    j = pj + 1;
  }
}

/** Steps turning `a` into `b` (two versions of one document), or null if the diff doesn't reproduce `b`. */
export function diffSteps(a: Node, b: Node): Step[] | null {
  if (a.eq(b)) return [];
  const changes: Change[] = [];
  blockChanges(a.content, b.content, 0, changes);
  // Last first, so each change's positions are still `a`'s.
  changes.sort((x, y) => y.from - x.from);
  const tr = new Transform(a);
  for (const c of changes) if (tr.maybeStep(new ReplaceStep(c.from, c.to, c.slice)).failed) return coarse(a, b);
  return tr.doc.eq(b) ? tr.steps : coarse(a, b);
}

/** One replacement covering everything that differs (the fallback). */
function coarse(a: Node, b: Node): Step[] | null {
  const tr = new Transform(a);
  const start = a.content.findDiffStart(b.content);
  const end = a.content.findDiffEnd(b.content);
  if (start == null || !end) return null;
  let { a: endA, b: endB } = end;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  if (tr.maybeStep(new ReplaceStep(start, endA, b.slice(start, endB))).failed || !tr.doc.eq(b)) return null;
  return tr.steps;
}

/**
 * The local edits (`steps`, made from `start`, giving `local`) carried onto
 * `target` (the shared doc, also a version of `start`). Null when the steps
 * don't replay from `start` or the doc's changes can't be expressed as steps:
 * the caller then keeps what it would have done without the edits.
 */
export function rebaseLocalEdits(start: Node, local: Node, steps: readonly Step[], target: Node): { doc: Node; dropped: number } | null {
  const replay = new Transform(start);
  for (const s of steps) if (replay.maybeStep(s).failed) return null;
  if (!replay.doc.eq(local)) return null;
  const over = diffSteps(start, target);
  if (!over) return null;

  const tr = new Transform(local);
  for (let i = steps.length - 1; i >= 0; i--) if (tr.maybeStep(steps[i].invert(replay.docs[i])).failed) return null;
  for (const s of over) if (tr.maybeStep(s).failed) return null;
  if (!tr.doc.eq(target)) return null;

  let dropped = 0;
  let mapFrom = steps.length;
  for (const s of steps) {
    const mapped = s.map(tr.mapping.slice(mapFrom));
    mapFrom--;
    // (setMirror: internal in the typings; prosemirror-collab's rebaseSteps uses it the same way.)
    if (mapped && !tr.maybeStep(mapped).failed) (tr.mapping as unknown as Mirrorable).setMirror(mapFrom, tr.steps.length - 1);
    else dropped++;
  }
  return { doc: tr.doc, dropped };
}
