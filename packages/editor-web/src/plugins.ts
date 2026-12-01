// ProseMirror plugins the JustNoted editor adds on top of Milkdown's presets,
// shared by the web editor (src/components/editor/milkdown-editor.tsx) and the
// app's WebView editor (src/webview/main.ts), so both edit a note the same way.

import { parserCtx } from "@milkdown/core";
import { $prose } from "@milkdown/utils";
import { keymap } from "@milkdown/prose/keymap";
import { Plugin, PluginKey } from "@milkdown/prose/state";
import { Slice } from "@milkdown/prose/model";
import { chainCommands } from "@milkdown/prose/commands";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/prose/view";
import {
  joinParagraphOntoListAbove,
  splitTaskItemUnchecked,
  toggleTaskAtCursor,
  unwrapListItemBackward,
} from "./list-commands";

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

// ── List keys: Enter, Mod-Enter and Backspace in lists and tasks ─────────────
// See list-commands.ts. These $prose keymaps run before Milkdown's own (its
// keymap plugin comes after every prose plugin), so they take the keys first
// and fall through to Milkdown's when they don't apply.
//  - Enter in a ticked task: the new item starts unticked.
//  - Mod-Enter (Ctrl+Enter, Cmd+Enter on a Mac): tick / untick the task at the
//    caret.
//  - Backspace at the start of a list item: first removes its bullet, number
//    or checkbox (the text stays in place as a paragraph); a second Backspace
//    joins that line onto the one above.
// On Android, Gboard's Enter and Backspace reach ProseMirror's keymaps as
// synthesised key events, so the app's editor behaves the same.
export const listKeys = $prose(() =>
  keymap({
    Enter: splitTaskItemUnchecked,
    "Mod-Enter": (state, dispatch, view) =>
      toggleTaskAtCursor((tr, pos, checked) => {
        if (!checked) return;
        tr.setMeta(taskTickKey, { add: pos });
        if (view) scheduleTickClear(view);
      })(state, dispatch, view),
    Backspace: chainCommands(unwrapListItemBackward, joinParagraphOntoListAbove),
  }),
);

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
/** The document position of the task item drawn as `li` (null if it isn't one). */
export function taskItemPos(view: EditorView, li: HTMLElement): number | null {
  let pos: number;
  try {
    pos = view.posAtDOM(li, 0);
  } catch {
    return null;
  }
  const $pos = view.state.doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (node.type.name === "list_item" && node.attrs.checked != null) return $pos.before(d);
  }
  return null;
}

export function toggleTaskItem(view: EditorView, li: HTMLElement, opts: TaskToggleOptions = {}): boolean {
  const from = taskItemPos(view, li);
  return from !== null && toggleTaskItemAt(view, from, opts);
}

/** Toggle the task item that starts at document position `from`. */
export function toggleTaskItemAt(view: EditorView, from: number, opts: TaskToggleOptions = {}): boolean {
  if (!view.editable) return false;
  const node = view.state.doc.nodeAt(from);
  if (!node || node.type.name !== "list_item" || node.attrs.checked == null) return false;
  const checked = !node.attrs.checked;
  opts.onBeforeEdit?.();
  const tr = view.state.tr.setNodeMarkup(from, undefined, { ...node.attrs, checked });
  // A short tick + strike-through animation (CSS: .jn-task-ticked), as a
  // node decoration: a class set on the DOM by hand is undone by
  // ProseMirror's own redraw.
  if (checked) tr.setMeta(taskTickKey, { add: from });
  view.dispatch(tr);
  if (checked) scheduleTickClear(view);
  opts.onToggled?.(checked);
  return true;
}

// ── The swiped task item following the finger ─────────────────────────────
// Drawn as a decoration (a style on the item's <li>), never by setting the
// style on the DOM by hand: ProseMirror's DOM observer treats a hand-made
// change to its DOM as foreign and redraws the item, which REPLACES the
// element under the finger. The browser keeps sending that touch's touchmove
// and touchend to the old, now detached, element, so the page never sees the
// rest of the swipe (issue I4: on Android the item didn't follow the finger
// and never ticked). A decoration is ProseMirror's own change: it patches the
// attribute in place and the element stays.
//
// Set through the view's own props, not a transaction: any transaction runs
// the plugins' appendTransaction (the trailing paragraph …), which can
// normalise the document and report a "change" for a swipe that ticked
// nothing.
/** Draw the task item at `pos` with `style` (a transform / transition), or clear it (null). */
export function showTaskSwipe(view: EditorView, pos: number | null, style: string | null): void {
  const doc = view.state.doc;
  const node = pos === null ? null : doc.nodeAt(pos);
  const set =
    pos === null || style === null || !node
      ? DecorationSet.empty
      : DecorationSet.create(doc, [Decoration.node(pos, pos + node.nodeSize, { style })]);
  // Only for the document it was made for: an edit or a reload drops it.
  view.setProps({ decorations: (state) => (state.doc === doc ? set : DecorationSet.empty) });
}

const TICK_MS = 450;
const taskTickKey = new PluginKey<DecorationSet>("jn-task-tick");

function scheduleTickClear(view: EditorView): void {
  setTimeout(() => {
    try {
      view.dispatch(view.state.tr.setMeta(taskTickKey, { clear: true }).setMeta("addToHistory", false));
    } catch {
      // editor gone
    }
  }, TICK_MS);
}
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
