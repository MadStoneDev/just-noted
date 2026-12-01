// The link under the caret, for the link popover (web: link-popover.tsx; app:
// a native popover fed by the WebView editor's `link` messages). Plain
// ProseMirror over Milkdown's `link` mark (attrs href, title), so it's
// unit-tested without a browser.

import type { EditorState, Transaction } from "@milkdown/prose/state";
import type { Mark } from "@milkdown/prose/model";

export interface LinkRange {
  from: number;
  to: number;
  href: string;
  text: string;
}

/**
 * The whole link the caret is in (or the selection lies inside), or null.
 * At a link's very end the caret counts as inside (where you land after
 * tapping its last letter); at its very start too.
 */
export function linkAtSelection(state: EditorState): LinkRange | null {
  const type = state.schema.marks.link;
  if (!type) return null;
  const { $from, from, to } = state.selection;
  const parent = $from.parent;
  if (!parent.isTextblock) return null;
  const start = $from.start();
  const offset = $from.parentOffset;

  // The text children with their offsets.
  const kids: { from: number; to: number; mark: Mark | undefined }[] = [];
  let pos = 0;
  parent.forEach((child) => {
    kids.push({ from: pos, to: pos + child.nodeSize, mark: child.isText ? type.isInSet(child.marks) : undefined });
    pos += child.nodeSize;
  });
  // The child at the caret: the one containing it, else the one ending at it, else starting at it.
  let idx = kids.findIndex((k) => k.mark && k.from < offset && offset < k.to);
  if (idx < 0) idx = kids.findIndex((k) => k.mark && k.to === offset);
  if (idx < 0) idx = kids.findIndex((k) => k.mark && k.from === offset);
  if (idx < 0) return null;
  const mark = kids[idx].mark!;
  // Extend over neighbours carrying the same link (bold inside a link splits the text nodes).
  let a = idx;
  let b = idx;
  while (a > 0 && kids[a - 1].mark?.eq(mark)) a--;
  while (b < kids.length - 1 && kids[b + 1].mark?.eq(mark)) b++;
  const range = { from: start + kids[a].from, to: start + kids[b].to };
  // A selection reaching outside the link isn't "in" it.
  if (from < range.from || to > range.to) return null;
  return { ...range, href: String(mark.attrs.href ?? ""), text: state.doc.textBetween(range.from, range.to, "") };
}

/**
 * Change a link's URL and/or its text. A new text replaces the link's text
 * (keeping the link and the text's other marks from its first character).
 */
export function updateLinkTr(state: EditorState, link: LinkRange, href: string, text?: string): Transaction | null {
  const type = state.schema.marks.link;
  if (!type) return null;
  const url = href.trim();
  if (!url) return null;
  const tr = state.tr;
  let to = link.to;
  const newText = text?.length ? text : null;
  if (newText !== null && newText !== link.text) {
    const marks = state.doc.resolve(link.from + 1).marks().filter((m) => m.type !== type);
    tr.replaceWith(link.from, link.to, state.schema.text(newText, marks));
    to = link.from + newText.length;
  }
  tr.removeMark(link.from, to, type);
  tr.addMark(link.from, to, type.create({ href: url, title: null }));
  return tr;
}

/** Remove the link (its text stays). */
export function unlinkTr(state: EditorState, link: LinkRange): Transaction | null {
  const type = state.schema.marks.link;
  if (!type) return null;
  return state.tr.removeMark(link.from, link.to, type);
}

/**
 * A URL short enough for a small popover: no scheme, no "www.", no trailing
 * slash, middle-truncated to `max` characters.
 */
export function shortenUrl(href: string, max = 32): string {
  let s = href.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^mailto:/i, "").replace(/^www\./i, "");
  if (s.endsWith("/") && s.indexOf("/") === s.length - 1) s = s.slice(0, -1);
  if (s.length <= max) return s;
  const head = Math.ceil((max - 1) * 0.6);
  const tail = max - 1 - head;
  return `${s.slice(0, head)}…${s.slice(s.length - tail)}`;
}

/** Only these open from the popover (never javascript: or data:). Adds https:// to a bare domain. */
export function openableUrl(href: string): string | null {
  const s = href.trim();
  if (/^(https?|mailto|tel):/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  if (/^[\w-]+(\.[\w-]+)+([/?#].*)?$/i.test(s)) return `https://${s}`;
  return null;
}
