// List and task-item key behaviour shared by the web editor and the app's
// WebView editor (wired up in plugins.ts). Plain ProseMirror commands over
// Milkdown's schema names (list_item with GFM's `checked`, bullet_list,
// ordered_list with `order`), so they are unit-tested without a browser.

import { NodeRange, type Node as ProseNode, type ResolvedPos } from "@milkdown/prose/model";
import { TextSelection, type Command, type Transaction } from "@milkdown/prose/state";
import { canJoin, liftTarget } from "@milkdown/prose/transform";
import { splitListItem } from "@milkdown/prose/schema-list";
import { joinTextblockBackward } from "@milkdown/prose/commands";

const isList = (n: ProseNode) => n.type.name === "bullet_list" || n.type.name === "ordered_list";
const isItem = (n: ProseNode) => n.type.name === "list_item";
const isTask = (n: ProseNode) => isItem(n) && n.attrs.checked != null;

/** The innermost task item around `$pos`: its position and node, or null. */
export function taskItemAt($pos: ResolvedPos): { pos: number; node: ProseNode } | null {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (isTask(node)) return { pos: $pos.before(d), node };
  }
  return null;
}

// ── Mod-Enter: tick / untick the task item at the caret ─────────────────────

/**
 * Toggles the task item the selection's head is in (the innermost one).
 * `onToggled` runs on the transaction before it is dispatched (the tick
 * animation hooks in there). Not in a task item: false, so the key falls
 * through (Mod-Enter also exits a table).
 */
export function toggleTaskAtCursor(
  onToggled?: (tr: Transaction, pos: number, checked: boolean) => void,
): Command {
  return (state, dispatch) => {
    const found = taskItemAt(state.selection.$head);
    if (!found) return false;
    if (!dispatch) return true;
    const checked = !found.node.attrs.checked;
    const tr = state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, checked });
    onToggled?.(tr, found.pos, checked);
    dispatch(tr);
    return true;
  };
}

// ── Enter in a ticked task: the new item starts unticked ────────────────────

/**
 * Enter in a ticked task item splits it like any list item, but the NEW item
 * is unticked (Apple Notes, Google Keep, Notion, Google Docs). The text keeps
 * its own state: at the very start of a ticked line the empty item opens
 * above it, unticked, and the line below stays ticked.
 */
export const splitTaskItemUnchecked: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type.name !== "paragraph") return false;
  const d = $from.depth - 1;
  if (d < 1) return false;
  const item = $from.node(d);
  if (!isItem(item) || item.attrs.checked !== true) return false;
  const atStart = state.selection.empty && $from.parentOffset === 0 && $from.parent.content.size > 0 && $from.index(d) === 0;

  let split: Transaction | null = null;
  if (!splitListItem(item.type)(state, (tr) => (split = tr))) return false;
  if (!dispatch) return true;
  const tr = split as unknown as Transaction;

  const $c = tr.selection.$from;
  let cd = -1;
  for (let k = $c.depth; k > 0; k--) {
    if (isItem($c.node(k))) {
      cd = k;
      break;
    }
  }
  if (cd > 1) {
    let pos = $c.before(cd);
    let node = $c.node(cd);
    if (atStart) {
      // The empty item opened above the caret's.
      const idx = $c.index(cd - 1);
      if (idx > 0) {
        node = $c.node(cd - 1).child(idx - 1);
        pos = $c.posAtIndex(idx - 1, cd - 1);
      }
    }
    if (node.attrs.checked === true) tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: false });
  }
  dispatch(tr.scrollIntoView());
  return true;
};

// ── Backspace at the start of a list item: two steps ────────────────────────

/**
 * Step one (Google Docs, Word, Notion): Backspace at the start of a list
 * item's first line removes its bullet / number / checkbox and leaves the text
 * where it is as a plain paragraph. The list splits around it; a numbered
 * list's remaining items keep counting on. A nested item's text stays inside
 * its parent item. Its own sub-items follow it.
 */
export const unwrapListItemBackward: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return false;
  const { $from } = sel;
  if ($from.parentOffset !== 0 || !$from.parent.isTextblock) return false;
  const d = $from.depth - 1; // the list item
  if (d < 2) return false;
  const item = $from.node(d);
  const list = $from.node(d - 1);
  if (!isItem(item) || !isList(list) || $from.index(d) !== 0) return false;

  const range = new NodeRange(state.doc.resolve($from.start(d)), state.doc.resolve($from.end(d)), d);
  const target = liftTarget(range);
  if (target == null) return false;
  if (!dispatch) return true;

  const itemIndex = $from.index(d - 1);
  const hasTail = itemIndex < list.childCount - 1;
  const tr = state.tr.lift(range, target);

  // Where the lifted blocks ended up, and what follows them.
  const $p = tr.doc.resolve(tr.mapping.map($from.pos));
  const parentDepth = $p.depth - 1;
  const parent = $p.node(parentDepth);
  const first = $p.index(parentDepth);
  const tailIndex = first + item.childCount;
  const tail = hasTail && tailIndex < parent.childCount ? parent.child(tailIndex) : null;
  const tailPos = tail ? $p.posAtIndex(tailIndex, parentDepth) : -1;

  // Numbered: the items after it keep their numbers (1. 2. 3. → 1. text 2.).
  if (tail && tail.type.name === "ordered_list" && list.type.name === "ordered_list") {
    const start = Number(list.attrs.order ?? 1) || 1;
    tr.setNodeMarkup(tailPos, undefined, { ...tail.attrs, order: start + itemIndex });
  }
  // The item's own sub-list now sits right before the rest of the list: one
  // list, as the Markdown would read back anyway.
  if (tail && item.childCount > 1 && isList(item.lastChild!) && canJoin(tr.doc, tailPos)) {
    tr.join(tailPos);
  }

  tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map($from.pos)));
  dispatch(tr.scrollIntoView());
  return true;
};

/**
 * Step two: Backspace at the start of a paragraph that comes right after a
 * list joins its text onto the end of the line above (the list's last line),
 * instead of ProseMirror's default of pulling the paragraph into the last item
 * as a second block.
 */
export const joinParagraphOntoListAbove: Command = (state, dispatch, view) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return false;
  const { $from } = sel;
  if ($from.parentOffset !== 0 || $from.parent.type.name !== "paragraph") return false;
  const d = $from.depth;
  if (d < 1) return false;
  const idx = $from.index(d - 1);
  if (idx === 0) return false;
  const above = $from.node(d - 1).child(idx - 1);
  if (!isList(above)) return false;
  let joined: Transaction | null = null;
  if (!joinTextblockBackward(state, (tr) => (joined = tr), view)) return false;
  if (!dispatch) return true;
  const tr = joined as unknown as Transaction;
  // The line was all that kept the list in two (step one split it): with it
  // gone, the halves are one list again.
  const seam = tr.mapping.map($from.after(d));
  const $seam = tr.doc.resolve(seam);
  const before = $seam.nodeBefore;
  const after = $seam.nodeAfter;
  if (before && after && isList(before) && before.type === after.type && canJoin(tr.doc, seam)) tr.join(seam);
  dispatch(tr.scrollIntoView());
  return true;
};
