// ProseMirror plugins the JustNoted editor adds on top of Milkdown's presets,
// shared by the web editor (src/components/editor/milkdown-editor.tsx) and the
// app's WebView editor (src/webview/main.ts), so both edit a note the same way.

import { parserCtx } from "@milkdown/core";
import { $prose } from "@milkdown/utils";
import { keymap } from "@milkdown/prose/keymap";
import { Plugin, PluginKey, TextSelection, type Command, type Transaction } from "@milkdown/prose/state";
import { Slice } from "@milkdown/prose/model";
import { joinBackward, joinTextblockBackward } from "@milkdown/prose/commands";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/prose/view";

// Markdown-on-paste. When someone pastes plain text that contains Markdown
// (### headings, **bold**, - lists, > quotes, ``` fences, [links](…)), convert
// it to real formatting instead of dropping the literal characters in. Rich
// HTML pastes (from web pages) already carry structure, so those fall through
// to ProseMirror's default handler untouched — this only rescues plain-text
// sources like AI chats, code editors and terminals.
const MD_BLOCK = /(^|\n)[ \t]{0,3}(#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t]|>[ \t]?|```|~~~)/;
const MD_INLINE = /\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|`[^`\n]+`|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\n]+\)/;
const RICH_HTML = /<(h[1-6]|ul|ol|li|pre|blockquote|table|thead|tbody|tr|td|th|img|a|strong|b|em|i|code|hr)\b/i;

export const markdownPaste = $prose((ctx) =>
  new Plugin({
    key: new PluginKey("jn-markdown-paste"),
    props: {
      handlePaste: (view, event) => {
        if (!view.editable) return false;
        const cd = event.clipboardData;
        if (!cd) return false;
        const text = cd.getData("text/plain");
        if (!text || !text.trim()) return false;
        // Respect genuinely structured HTML — let the default paste keep it.
        const html = cd.getData("text/html");
        if (html && RICH_HTML.test(html)) return false;
        // Only intervene when the text actually looks like Markdown, so plain
        // prose keeps its exact characters.
        if (!MD_BLOCK.test(text) && !MD_INLINE.test(text)) return false;
        let doc;
        try {
          doc = ctx.get(parserCtx)(text);
        } catch {
          return false;
        }
        if (!doc || doc.content.size === 0) return false;
        const slice = Slice.maxOpen(doc.content);
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
        event.preventDefault();
        return true;
      },
    },
  })
);

export const codeBlockEscape = $prose(() =>
  keymap({
    ArrowDown: (state, dispatch) => {
      const { $head } = state.selection;
      if ($head.node().type.name !== "code_block") return false;
      // Only when cursor is on the last line
      const textAfterCursor = $head.node().textContent.substring($head.parentOffset);
      if (textAfterCursor.includes("\n")) return false;
      const afterPos = $head.after();
      // If code block is at the end of the document, insert a paragraph after it
      if (afterPos >= state.doc.content.size && dispatch) {
        const tr = state.tr.insert(afterPos, state.schema.nodes.paragraph.create());
        dispatch(tr.setSelection((tr.selection.constructor as any).near(tr.doc.resolve(afterPos + 1))));
        return true;
      }
      return false;
    },
    ArrowUp: (state, dispatch) => {
      const { $head } = state.selection;
      if ($head.node().type.name !== "code_block") return false;
      // Only when cursor is on the first line
      const textBeforeCursor = $head.node().textContent.substring(0, $head.parentOffset);
      if (textBeforeCursor.includes("\n")) return false;
      const beforePos = $head.before();
      // If code block is at the start of the document, insert a paragraph before it
      if (beforePos === 0 && dispatch) {
        const tr = state.tr.insert(0, state.schema.nodes.paragraph.create());
        dispatch(tr.setSelection((tr.selection.constructor as any).near(tr.doc.resolve(1))));
        return true;
      }
      return false;
    },
  })
);

// Backspace immediately after a markdown input rule fired (e.g. "1. " → a
// numbered list, "# " → a heading) should revert the conversion back to the
// literal text instead of deleting it. Milkdown's Backspace already chains
// undoInputRule, BUT a follow-up transaction (the trailing-paragraph plugin)
// clears prosemirror's input-rule undo state before Backspace is pressed, so the
// built-in behaviour never triggers. This plugin captures the undo info the
// moment a rule fires — surviving those follow-up transactions — and reverts it.
const inputRuleUndoKey = new PluginKey("jn-input-rule-undo");

interface InputRuleUndoable {
  transform: { steps: { invert(doc: unknown): unknown }[]; docs: unknown[] };
  from: number;
  to: number;
  text: string | null;
}

function readInputRulesUndoable(state: {
  plugins: readonly {
    spec: { isInputRules?: boolean };
    getState(s: unknown): unknown;
  }[];
}): InputRuleUndoable | null {
  for (const plugin of state.plugins) {
    if (plugin.spec?.isInputRules) {
      const stored = plugin.getState(state);
      if (stored) return stored as InputRuleUndoable;
    }
  }
  return null;
}

export const inputRuleUndo = $prose(
  () =>
    new Plugin<InputRuleUndoable | null>({
      key: inputRuleUndoKey,
      state: {
        init: () => null,
        apply(tr, value) {
          const meta = tr.getMeta(inputRuleUndoKey);
          if (meta !== undefined) return meta as InputRuleUndoable | null;
          // Follow-up transactions (e.g. the trailing paragraph) must not clear
          // the captured undo; only a real edit / selection change does.
          if (tr.getMeta("appendedTransaction")) return value;
          if (tr.docChanged || tr.selectionSet) return null;
          return value;
        },
      },
      // Runs after every plugin's apply, so the input-rules plugin's fresh undo
      // state is readable here even though this plugin is ordered before it.
      appendTransaction(_trs, _oldState, newState) {
        const undoable = readInputRulesUndoable(
          newState as unknown as Parameters<typeof readInputRulesUndoable>[0],
        );
        if (undoable && inputRuleUndoKey.getState(newState) == null) {
          return newState.tr
            .setMeta(inputRuleUndoKey, undoable)
            .setMeta("addToHistory", false);
        }
        return null;
      },
      props: {
        handleKeyDown(view, event) {
          if (
            event.key !== "Backspace" ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey
          ) {
            return false;
          }
          const undoable = inputRuleUndoKey.getState(view.state);
          if (!undoable) return false;

          const { transform, from, to, text } = undoable;
          const tr = view.state.tr;
          for (let j = transform.steps.length - 1; j >= 0; j--) {
            tr.step(transform.steps[j].invert(transform.docs[j]) as never);
          }
          if (text) {
            const marks = tr.doc.resolve(from).marks();
            tr.replaceWith(from, to, view.state.schema.text(text, marks));
          } else {
            tr.delete(from, to);
          }
          view.dispatch(tr);
          return true;
        },
      },
    }),
);

// ── Soft line break (Shift+Enter) everywhere ────────────────────────────────
// Desktop Shift+Enter reaches Milkdown's hardbreak keymap as a keydown. On
// Android, Gboard's Shift+Enter arrives as a `beforeinput` with inputType
// "insertLineBreak" and no usable keydown; ProseMirror then read the DOM's
// own <br>, which in a list item happened to become a hard break and in a
// plain paragraph didn't. Handle the input event the same way everywhere.
export const softBreak = $prose(
  () =>
    new Plugin({
      key: new PluginKey("jn-soft-break"),
      props: {
        handleDOMEvents: {
          beforeinput: (view, event) => {
            if ((event as InputEvent).inputType !== "insertLineBreak" || !view.editable) return false;
            const br = view.state.schema.nodes.hardbreak;
            if (!br) return false;
            event.preventDefault();
            view.dispatch(view.state.tr.replaceSelectionWith(br.create()).scrollIntoView());
            return true;
          },
        },
      },
    }),
);

// ── Backspace at the start of a list item joins it onto the previous line ───
// ProseMirror's joinBackward merges the item into the previous one as a
// second paragraph (a paragraph-sized gap inside one bullet). Join the text
// onto the end of the previous item's line instead, as word processors do;
// any nested list the item had comes along. Only for the first paragraph of
// a list item that has a previous sibling; everything else is untouched.
export const joinListItemBackward: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return false;
  const { $from } = sel;
  if ($from.parentOffset !== 0 || !$from.parent.isTextblock) return false;
  const d = $from.depth;
  if (d < 2) return false;
  const item = $from.node(d - 1);
  if (item.type.name !== "list_item" || $from.index(d - 1) !== 0) return false;
  if ($from.index(d - 2) === 0) return false; // first item: Milkdown's lift applies
  let first: Transaction | null = null;
  if (!joinBackward(state, (t) => (first = t))) return false;
  if (!first) return false;
  const firstTr = first as Transaction;
  const mid = state.apply(firstTr);
  let second: Transaction | null = null;
  joinTextblockBackward(mid, (t) => (second = t));
  if (!dispatch) return true;
  if (!second) {
    dispatch(firstTr.scrollIntoView());
    return true;
  }
  const secondTr = second as Transaction;
  const tr = state.tr;
  for (const step of firstTr.steps) tr.step(step);
  for (const step of secondTr.steps) tr.step(step);
  tr.setSelection(TextSelection.create(tr.doc, secondTr.selection.from));
  dispatch(tr.scrollIntoView());
  return true;
};

export const listItemBackspace = $prose(() => keymap({ Backspace: joinListItemBackward }));

// ── Task checkboxes: tap to tick ────────────────────────────────────────────
// The checkbox is the task item's ::before, in the item's left padding (an
// all-task list) or in the bullet gutter left of it (a list mixing bullets and
// tasks). Handled on mousedown / touchstart, before ProseMirror moves the caret,
// so ticking never opens the keyboard or jumps the cursor.

export interface TaskToggleOptions {
  /** Called before the change is dispatched (the host's "user input" signal). */
  onBeforeEdit?: () => void;
  /** Called after a task was ticked (true) or unticked (false). */
  onToggled?: (checked: boolean) => void;
}

/** Whether a point (client coordinates) hits a task item's checkbox. */
export function taskCheckboxHit(li: HTMLElement, clientX: number): boolean {
  const rect = li.getBoundingClientRect();
  const x = clientX - rect.left;
  const padded = parseFloat(getComputedStyle(li).paddingLeft) > 0;
  return padded ? x >= -4 && x <= 28 : x >= -28 && x <= 2;
}

/** Tick / untick the task item whose DOM is `li`. True if it toggled. */
export function toggleTaskItem(view: EditorView, li: HTMLElement, opts: TaskToggleOptions = {}): boolean {
  if (!view.editable) return false;
  let pos: number;
  try {
    pos = view.posAtDOM(li, 0);
  } catch {
    return false;
  }
  const $pos = view.state.doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (node.type.name !== "list_item" || node.attrs.checked == null) continue;
    const from = $pos.before(d);
    const checked = !node.attrs.checked;
    opts.onBeforeEdit?.();
    const tr = view.state.tr.setNodeMarkup(from, undefined, { ...node.attrs, checked });
    // A short tick + strike-through animation (CSS: .jn-task-ticked), as a
    // node decoration: a class set on the DOM by hand is undone by
    // ProseMirror's own redraw.
    if (checked) tr.setMeta(taskTickKey, { add: from });
    view.dispatch(tr);
    if (checked) {
      setTimeout(() => {
        try {
          view.dispatch(view.state.tr.setMeta(taskTickKey, { clear: true }).setMeta("addToHistory", false));
        } catch {
          // editor gone
        }
      }, TICK_MS);
    }
    opts.onToggled?.(checked);
    return true;
  }
  return false;
}

const TICK_MS = 450;
const taskTickKey = new PluginKey<DecorationSet>("jn-task-tick");
const taskTickDecorations = $prose(
  () =>
    new Plugin<DecorationSet>({
      key: taskTickKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          const meta = tr.getMeta(taskTickKey) as { add?: number; clear?: boolean } | undefined;
          if (meta?.clear) return DecorationSet.empty;
          set = set.map(tr.mapping, tr.doc);
          if (meta?.add !== undefined) {
            const node = tr.doc.nodeAt(meta.add);
            if (node) set = set.add(tr.doc, [Decoration.node(meta.add, meta.add + node.nodeSize, { class: "jn-task-ticked" })]);
          }
          return set;
        },
      },
      props: { decorations: (state) => taskTickKey.getState(state) },
    }),
);

export function taskCheckbox(opts: TaskToggleOptions = {}) {
  // A tap is touchstart … then the browser's emulated mousedown. ProseMirror's
  // touchstart listener is passive, so preventDefault can't stop the second
  // one: ignore a mouse press that follows a touch toggle.
  let lastTouchToggle = 0;
  const press = (view: EditorView, event: Event, clientX: number, touch: boolean): boolean => {
    const target = event.target as HTMLElement | null;
    const li = target?.closest?.("li[data-item-type='task']") as HTMLElement | null;
    if (!li || !view.dom.contains(li) || !view.editable) return false;
    if (!taskCheckboxHit(li, clientX)) return false;
    if (event.cancelable) event.preventDefault();
    if (!touch && Date.now() - lastTouchToggle < 800) return true;
    const done = toggleTaskItem(view, li, opts);
    if (done && touch) lastTouchToggle = Date.now();
    return done;
  };
  return [
    taskTickDecorations,
    $prose(
    () =>
      new Plugin({
        key: new PluginKey("jn-task-checkbox"),
        props: {
          handleDOMEvents: {
            mousedown: (view, event) => press(view, event, (event as MouseEvent).clientX, false),
            touchstart: (view, event) => {
              const t = (event as TouchEvent).touches[0];
              return t ? press(view, event, t.clientX, true) : false;
            },
          },
        },
      }),
    ),
  ];
}
