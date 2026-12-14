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

// ── Markdown inserted by the keyboard (the app) ────────────────────────────
// Gboard's clipboard strip (and some keyboards' "paste" suggestions) insert the
// clip as typed text, not as a paste: one insertText / composition commit
// carrying the whole thing, so the paste handler above never sees it and its
// Markdown stays literal. A single keyboard insert of several characters that
// looks like Markdown is converted the same way a paste is. Normal typing
// (one character at a time), autocorrect and suggestion taps (one word, no
// Markdown) are never touched: the text must contain a line break, or start
// with a block marker (# , - , 1. , > , ```), or carry inline Markdown
// (**bold**, *italic*, `code`, [link](url)).

/** Whether one keyboard insert should be converted like a paste. Pure, tested. */
export function looksLikeKeyboardMarkdown(data: string | null | undefined): boolean {
  if (!data || data.length < 3 || !data.trim()) return false;
  const multiline = /\n/.test(data.trim());
  const block = MD_BLOCK.test(data.replace(/^\s+/, (m) => (m.includes("\n") ? "\n" : "")));
  if (multiline) return block || MD_INLINE.test(data);
  // One line: a block marker at its very start, or inline Markdown. A word
  // with a trailing space (a suggestion tap) never matches either.
  return /^[ \t]{0,3}(#{1,6}[ \t]+\S|[-*+][ \t]+\S|\d+[.)][ \t]+\S|>[ \t]?\S|```|~~~)/.test(data) || MD_INLINE.test(data);
}

/** Plain text of a doc range as the keyboard would have typed it (blocks on new lines). */
function normaliseTyped(t: string): string {
  return t.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/\n+/g, "\n").trim();
}

export const keyboardMarkdownInsert = $prose((ctx) => {
  let pending: { data: string; at: number } | null = null;
  const parse = (text: string) => {
    try {
      const doc = ctx.get(parserCtx)(text);
      return doc && doc.content.size > 0 ? doc : null;
    } catch {
      return null;
    }
  };
  return new Plugin({
    key: new PluginKey("jn-keyboard-markdown"),
    props: {
      handleDOMEvents: {
        beforeinput: (view, event) => {
          const e = event as InputEvent;
          if (!view.editable) return false;
          if (e.inputType !== "insertText" && e.inputType !== "insertReplacementText" && e.inputType !== "insertCompositionText") return false;
          const data = e.data ?? e.dataTransfer?.getData("text/plain") ?? null;
          if (!looksLikeKeyboardMarkdown(data)) return false;
          if (e.cancelable && e.inputType !== "insertCompositionText") {
            const doc = parse(data!);
            if (!doc) return false;
            e.preventDefault();
            view.dispatch(view.state.tr.replaceSelection(Slice.maxOpen(doc.content)).scrollIntoView().setMeta("uiEvent", "paste"));
            return true;
          }
          // Not cancelable (an IME commit): fix it up once it has landed.
          pending = { data: data!, at: Date.now() };
          return false;
        },
      },
    },
    view: () => ({
      update(view, prev) {
        const p = pending;
        if (!p || view.state.doc === prev.doc) return;
        if (Date.now() - p.at > 1000) {
          pending = null;
          return;
        }
        if (view.composing) return;
        pending = null;
        const start = prev.doc.content.findDiffStart(view.state.doc.content);
        const end = prev.doc.content.findDiffEnd(view.state.doc.content);
        if (start == null || !end) return;
        const to = Math.max(start, end.b);
        // Only when what landed is exactly the inserted text: never touches anything else.
        if (normaliseTyped(view.state.doc.textBetween(start, to, "\n", "\n")) !== normaliseTyped(p.data)) return;
        const doc = parse(p.data);
        if (!doc) return;
        setTimeout(() => {
          if (view.isDestroyed) return;
          try {
            view.dispatch(view.state.tr.replaceRange(start, to, Slice.maxOpen(doc.content)).setMeta("uiEvent", "paste").scrollIntoView());
          } catch {}
        }, 0);
      },
    }),
  });
});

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
/** Read a pending DOM selection change into the editor state (ProseMirror reads it lazily). */
export function syncSelectionFromDom(view: EditorView): void {
  try {
    (view as unknown as { domObserver?: { flush(): void } }).domObserver?.flush();
  } catch {}
}

// ── Enter on iPad / iPhone Safari ───────────────────────────────────────────
// On iOS ProseMirror never handles Enter's keydown (preventing it confuses the
// on-screen keyboard): it lets WebKit insert the paragraph, then guesses from
// the DOM change that Enter was pressed and runs the Enter keymap. At the end
// of the last list item WebKit's change doesn't look like Enter to it, so the
// DOM was read as-is: an empty paragraph after the list instead of a new item
// (both keyboards; an iPad with a hardware keyboard is iOS too). WebKit does
// announce the key as a cancelable `beforeinput` "insertParagraph" first, so
// on Apple's WebKit that event runs the same Enter commands as a desktop
// keydown (new item, empty item ends the list, task items start unticked) and
// cancels ProseMirror's own fallback for the key. Desktop Safari handles
// Enter's keydown, so its beforeinput never comes; Android keeps its path.
const appleWebKit =
  typeof navigator !== "undefined" && /Apple Computer/.test(navigator.vendor ?? "");

/** A keydown for Enter as ProseMirror makes one to run the keymaps. */
function enterKeyEvent(): KeyboardEvent {
  const event = document.createEvent("Event") as KeyboardEvent & { keyCode: number; key: string; code: string };
  event.initEvent("keydown", true, true);
  Object.defineProperty(event, "keyCode", { value: 13 });
  Object.defineProperty(event, "key", { value: "Enter" });
  Object.defineProperty(event, "code", { value: "Enter" });
  return event;
}

/** beforeinput "insertParagraph" on Apple's WebKit → the Enter keymap. */
function handleAppleEnter(view: EditorView, event: InputEvent): boolean {
  if (event.inputType !== "insertParagraph" || !event.cancelable) return false;
  if (!appleWebKit || !view.editable || view.composing) return false;
  // A tap just before may not be read from the DOM yet: the new line goes where the caret is.
  syncSelectionFromDom(view);
  const handled = view.someProp("handleKeyDown", (f) => f(view, enterKeyEvent()));
  if (!handled) return false;
  event.preventDefault();
  // ProseMirror's iOS Enter fallback (a timer that runs Enter itself if no DOM
  // change came) must not press it a second time.
  const input = (view as unknown as { input?: { lastIOSEnter: number } }).input;
  if (input) input.lastIOSEnter = 0;
  return true;
}

export const softBreak = $prose(
  () =>
    new Plugin({
      key: new PluginKey("jn-soft-break"),
      props: {
        // Enter / Shift+Enter right after a tap: read the moved caret first
        // (ProseMirror picks it up from the DOM lazily), so the break or the
        // new line goes where the caret is.
        handleKeyDown: (view, event) => {
          if (event.key === "Enter") syncSelectionFromDom(view);
          return false;
        },
        handleDOMEvents: {
          beforeinput: (view, event) => {
            if (handleAppleEnter(view, event as InputEvent)) return true;
            if ((event as InputEvent).inputType !== "insertLineBreak" || !view.editable) return false;
            const br = view.state.schema.nodes.hardbreak;
            if (!br) return false;
            event.preventDefault();
            // A tap just before (the caret moved) may not be read from the DOM
            // yet: read it now, so the break goes where the caret is.
            syncSelectionFromDom(view);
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
  /** Called after a task was ticked (true) or unticked (false); `from` is the task item's position. */
  onToggled?: (checked: boolean, from: number) => void;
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
  // An item ProseMirror has just redrawn (a tap ticked it a moment ago) has
  // left the document: posAtDOM answers -1 for it, not a position.
  if (!li.isConnected || !view.dom.contains(li)) return null;
  let $pos;
  try {
    const pos = view.posAtDOM(li, 0);
    if (pos < 0 || pos > view.state.doc.content.size) return null;
    $pos = view.state.doc.resolve(pos);
  } catch {
    return null;
  }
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
  opts.onToggled?.(checked, from);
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
  // The touch that just ticked a box: its touchend is cancelled, so the touch
  // doesn't end as a tap on the editor. (ProseMirror listens to touchstart
  // passively: preventDefault there does nothing.) When the editor has focus
  // (keyboard up, or put away with Back), Android's WebView answers that tap
  // by showing the keyboard and scrolling the caret into view: the note
  // jumped back to wherever the caret was, often near the top.
  // Listened for on the element the touch started on: ticking redraws the
  // item, and the browser sends the rest of the touch to that element even
  // once it has left the document, where the editor's own listeners never
  // hear it (as the swipe code in webview/main.ts does).
  const cancelTapOf = (event: Event) => {
    const target = event.target;
    if (!target) return;
    const end = (e: Event) => {
      if ((e as TouchEvent).touches?.length) return; // another finger is still down
      target.removeEventListener("touchend", end);
      target.removeEventListener("touchcancel", end);
      if (e.type === "touchend" && e.cancelable) e.preventDefault();
    };
    target.addEventListener("touchend", end, { passive: false });
    target.addEventListener("touchcancel", end, { passive: false });
  };
  const press = (view: EditorView, event: Event, clientX: number, touch: boolean): boolean => {
    const target = event.target as HTMLElement | null;
    const li = target?.closest?.("li[data-item-type='task']") as HTMLElement | null;
    if (!li || !view.dom.contains(li) || !view.editable) return false;
    if (!taskCheckboxHit(li, clientX)) return false;
    if (event.cancelable) event.preventDefault();
    if (!touch && Date.now() - lastTouchToggle < 800) return true;
    const done = toggleTaskItem(view, li, opts);
    if (done && touch) {
      lastTouchToggle = Date.now();
      cancelTapOf(event);
    }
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
