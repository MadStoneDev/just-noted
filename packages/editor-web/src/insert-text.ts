// "Speak a note" into an open note: put spoken words where the caret was, as
// plain text (never parsed as Markdown), in one transaction. Pure: the
// WebView editor (webview/main.ts) dispatches it as a single undo step.

import { TextSelection, type EditorState, type Transaction } from "@milkdown/prose/state";
import type { Mark, ResolvedPos } from "@milkdown/prose/model";

const SPACE = /\s/;
/** Nothing goes between these and the words: "(words", "“words". */
const OPENERS = /[([{“‘"'/-]/;
/** Nothing goes between the words and these: "words.", "words)". */
const CLOSERS = /[.,;:!?)\]}”’"'/-]/;

/** The words with the spaces they need between `before` and `after` (one character each, "" at a line's edge). */
export function spacedWords(words: string, before: string, after: string): string {
  const lead = before && !SPACE.test(before) && !OPENERS.test(before) ? " " : "";
  const tail = after && !SPACE.test(after) && !CLOSERS.test(after) ? " " : "";
  return lead + words + tail;
}

/** Formatting at the caret carries on (bold stays bold), but not a link or inline code. */
function carriedMarks($pos: ResolvedPos): readonly Mark[] {
  return $pos.marks().filter((m) => m.type.name !== "link" && m.type.name !== "inlineCode");
}

/**
 * Insert `words` at the caret (`atCaret`), else at the end of the note.
 * Selected text is kept: the words go after it. The caret ends up after the
 * words. Null: nothing to insert.
 */
export function insertWordsTr(state: EditorState, words: string, atCaret: boolean): Transaction | null {
  const text = words.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const { schema, doc } = state;
  const tr = state.tr;

  const $to = state.selection.$to;
  if (atCaret && $to.parent.isTextblock) {
    const from = $to.pos;
    const before = $to.parentOffset > 0 ? $to.parent.textBetween($to.parentOffset - 1, $to.parentOffset, "", " ") : "";
    const after = $to.parentOffset < $to.parent.content.size ? $to.parent.textBetween($to.parentOffset, $to.parentOffset + 1, "", " ") : "";
    const full = spacedWords(text, before, after);
    tr.insert(from, schema.text(full, $to.parent.type.spec.code ? [] : carriedMarks($to)));
    const caret = from + full.length - (full.endsWith(" ") ? 1 : 0);
    return tr.setSelection(TextSelection.create(tr.doc, caret));
  }

  // The end of the note: its empty last line, or a new one.
  const paragraph = schema.nodes.paragraph;
  if (!paragraph) return null;
  const last = doc.lastChild;
  const end = doc.content.size;
  if (last?.type === paragraph && last.content.size === 0) tr.insert(end - 1, schema.text(text));
  else tr.insert(end, paragraph.create(null, schema.text(text)));
  return tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1));
}
