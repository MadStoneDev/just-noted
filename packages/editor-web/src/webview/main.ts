// The editor the mobile app runs in its WebView (docs/mobile/PLAN.md §2).
// Built into one self-contained HTML file by build.mjs; the app bundles that
// file, so nothing loads from the network and there's no white flash.
//
// Same editor as the website: Milkdown with the same presets and plugins, the
// same markdown-io options (so a note opened on the phone serialises exactly
// as on the web), the same paste / input-rule / code-block plugins and the
// same format commands. What's web-only stays out: the note-switch shortcuts,
// slash menu, link popover and docked toolbar (the app has a native bar).
// Collaboration (Yjs) joins in milestone (e).
//
// Protocol: ../bridge.ts. Every message about a note carries its noteId, and
// the app ignores messages for a note it's no longer showing.

import {
  Editor,
  rootCtx,
  defaultValueCtx,
  remarkStringifyOptionsCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  serializerCtx,
} from "@milkdown/core";
import { commonmark } from "@milkdown/preset-commonmark";
import { gfm } from "@milkdown/preset-gfm";
import { listener, listenerCtx } from "@milkdown/plugin-listener";
import { history, undoCommand, redoCommand } from "@milkdown/plugin-history";
import { clipboard } from "@milkdown/plugin-clipboard";
import { trailing } from "@milkdown/plugin-trailing";
import { indent, indentConfig } from "@milkdown/plugin-indent";
import { cursor } from "@milkdown/plugin-cursor";
import { $prose, callCommand } from "@milkdown/utils";
import { Plugin, PluginKey } from "@milkdown/prose/state";
import type { Node as ProseNode } from "@milkdown/prose/model";
import type { EditorView } from "@milkdown/prose/view";
import { EDITING_INPUT_EVENTS, isEditingInputEvent } from "@justnoted/core/editor-save-decision";
import { cleanCorruptedMarkdown, markdownStringifyOptions, emptyLineMarker } from "../markdown-io";
import { highlight } from "../highlight-plugin";
import {
  markdownPaste,
  codeBlockEscape,
  inputRuleUndo,
  softBreak,
  listItemBackspace,
  taskCheckbox,
  toggleTaskItem,
} from "../plugins";
import { taskSwipeCommits, taskSwipeMove, taskSwipeShift, type TaskSwipeState } from "../task-swipe";
import { htmlToMarkdown } from "../html-to-markdown";
import { computeActive, createFormatActions, type ActiveState } from "../format-commands";
import { BRIDGE_VERSION, type EditorTheme, type FormatCommand, type FromEditor, type HScrollRect, type ToEditor } from "../bridge";

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(data: string): void };
    __jn?: { receive(msg: ToEditor | string): void };
    __jnTheme?: EditorTheme;
  }
}

function post(msg: FromEditor): void {
  try {
    window.ReactNativeWebView?.postMessage(JSON.stringify(msg));
  } catch {
    // no host (opened in a browser for debugging)
  }
}

window.addEventListener("error", (e) => post({ type: "error", message: String(e.message || e.error) }));
window.addEventListener("unhandledrejection", (e) => post({ type: "error", message: String(e.reason) }));

// ── Theme ───────────────────────────────────────────────────────────────────

function applyTheme(t: EditorTheme): void {
  const r = document.documentElement.style;
  for (const [k, v] of Object.entries(t.colors)) r.setProperty(`--${k}`, v);
  r.setProperty("--editor-font-size", `${t.fontSize}px`);
  r.setProperty("--bottom-inset", `${t.bottomInset}px`);
  document.documentElement.dataset.scheme = t.scheme;
  if (t.reduceMotion) document.documentElement.dataset.reduceMotion = "1";
  else delete document.documentElement.dataset.reduceMotion;
}
if (window.__jnTheme) applyTheme(window.__jnTheme);

// ── Editor state ────────────────────────────────────────────────────────────

const host = document.getElementById("editor")!;

let editor: Editor | null = null;
let noteId: string | null = null;
let readOnly = false;
/** The doc as of the last `change` sent (seeded with the loaded doc). */
let emittedDoc: ProseNode | null = null;
let lastActive = "";
let loadSeq = 0;

const urlWaiters = new Map<string, (url: string | null) => void>();
let urlSeq = 0;

function inputSeen(): void {
  if (noteId) post({ type: "inputSeen", noteId });
}

// Store content → the Markdown the editor loads (legacy notes may hold HTML),
// exactly as the web's milkdown-editor does.
function toEditorMarkdown(content: string, contentFormat: "markdown" | "html"): string {
  if (!content) return "";
  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(content.trim());
  const actuallyMarkdown = contentFormat === "markdown" || !looksLikeHtml;
  return cleanCorruptedMarkdown(actuallyMarkdown ? content : htmlToMarkdown(content));
}

// Records the loaded doc when the view mounts, as the baseline flush and the
// listener compare against (an untouched note never sends a "change").
const seedEmittedDoc = $prose(
  () =>
    new Plugin({
      key: new PluginKey("JN_SEED_EMITTED_DOC"),
      view: (view) => {
        if (!emittedDoc) emittedDoc = view.state.doc;
        return {
          update: (v: EditorView) => reportSelection(v),
        };
      },
    }),
);

const taskOpts = {
  onBeforeEdit: () => inputSeen(),
  onToggled: () => post({ type: "haptic", style: "light" }),
};

function reportSelection(view: EditorView): void {
  if (!noteId) return;
  let active: ActiveState;
  try {
    active = computeActive(view.state);
  } catch {
    return;
  }
  const key = JSON.stringify(active);
  if (key === lastActive) return;
  lastActive = key;
  post({ type: "selection", noteId, active });
}

function view(): EditorView | null {
  try {
    return editor ? editor.action((ctx) => ctx.get(editorViewCtx)) : null;
  } catch {
    return null;
  }
}

/** Send any change the debounced listener hasn't sent yet; return the current text. */
function flushNow(): string | null {
  if (!editor || !noteId) return null;
  try {
    return editor.action((ctx) => {
      const doc = ctx.get(editorViewCtx).state.doc;
      const markdown = ctx.get(serializerCtx)(doc);
      if (emittedDoc && !emittedDoc.eq(doc)) {
        emittedDoc = doc;
        post({ type: "change", noteId: noteId!, markdown });
      }
      return markdown;
    });
  } catch {
    return null;
  }
}

async function load(msg: Extract<ToEditor, { type: "load" }>): Promise<void> {
  const seq = ++loadSeq;
  // Leaving the previous note: send its last keystrokes first.
  flushNow();
  const old = editor;
  editor = null;
  noteId = null;
  emittedDoc = null;
  lastActive = "";
  if (old) await old.destroy().catch(() => {});
  if (seq !== loadSeq) return;
  host.innerHTML = "";
  host.style.setProperty("--placeholder", JSON.stringify(msg.placeholder));
  readOnly = msg.readOnly;

  const id = msg.noteId;
  const initial = toEditorMarkdown(msg.markdown, msg.contentFormat);
  const made = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, host);
      ctx.set(editorViewOptionsCtx, {
        editable: () => !readOnly,
        attributes: { spellcheck: "true", autocapitalize: "sentences", autocorrect: "on" },
        // A small, fixed margin between the caret line and the bottom of the
        // WebView (which ends at the formatting bar).
        scrollMargin: { top: 24, bottom: 24, left: 0, right: 0 },
        scrollThreshold: { top: 24, bottom: 24, left: 0, right: 0 },
      });
      ctx.set(defaultValueCtx, initial);
      ctx.set(remarkStringifyOptionsCtx, markdownStringifyOptions);
      ctx.set(indentConfig.key, { type: "space" as const, size: 2 });
      ctx
        .get(listenerCtx)
        .markdownUpdated((lctx, markdown, prev) => {
          if (markdown === prev || noteId !== id) return;
          try {
            const doc = lctx.get(editorViewCtx).state.doc;
            if (emittedDoc?.eq(doc)) return;
            emittedDoc = doc;
          } catch {}
          post({ type: "change", noteId: id, markdown });
        })
        .focus(() => post({ type: "focus", noteId: id }))
        .blur(() => post({ type: "blur", noteId: id }));
    })
    .use(commonmark)
    .use(gfm)
    .use(emptyLineMarker)
    .use(highlight)
    .use(listener)
    .use(history)
    .use(markdownPaste)
    .use(clipboard)
    .use(trailing)
    .use(indent)
    .use(cursor)
    .use(codeBlockEscape)
    .use(inputRuleUndo)
    .use(listItemBackspace)
    .use(softBreak)
    .use(taskCheckbox(taskOpts))
    .use(seedEmittedDoc);

  const created = await made.create();
  if (seq !== loadSeq) {
    await created.destroy().catch(() => {});
    return;
  }
  editor = created;
  noteId = id;
  post({ type: "loaded", noteId: id });
  scheduleRects();
  if (msg.focus && !readOnly) focusEnd();
}

function focusEnd(): void {
  const v = view();
  if (!v) return;
  v.focus();
}

function setReadOnly(value: boolean): void {
  readOnly = value;
  const v = view();
  v?.setProps({ editable: () => !readOnly });
}

const actions = createFormatActions(() => editor ?? undefined, {
  onBeforeEdit: inputSeen,
  askUrl: (label) =>
    new Promise<string | null>((resolve) => {
      const requestId = `u${++urlSeq}`;
      urlWaiters.set(requestId, resolve);
      post({ type: "askUrl", requestId, label });
    }),
});

function runCommand(c: FormatCommand): void {
  if (readOnly || !editor) return;
  switch (c.name) {
    case "bold": return actions.bold();
    case "italic": return actions.italic();
    case "strike": return actions.strike();
    case "code": return actions.code();
    case "link": return actions.toggleLink();
    case "paragraph": return actions.paragraph();
    case "blockquote": return actions.blockquote();
    case "codeBlock": return actions.codeBlock();
    case "hr": return actions.hr();
    case "indent": return actions.indent();
    case "outdent": return actions.outdent();
    case "heading": return actions.heading(c.level);
    case "list": return actions.list(c.kind);
    case "lineBreak": return actions.lineBreak();
    case "checklist": return actions.checklist();
    case "undo":
    case "redo":
      inputSeen();
      try {
        editor.action(callCommand(c.name === "undo" ? undoCommand.key : redoCommand.key));
      } catch {}
      return;
  }
}

// Real input, in the capture phase: ahead of ProseMirror's handlers, so ahead
// of the change they emit. On Android, Gboard's keydown is "Unidentified"
// (not counted); its beforeinput / compositionstart are.
for (const t of EDITING_INPUT_EVENTS) {
  host.addEventListener(
    t,
    (e) => {
      if (!readOnly && isEditingInputEvent(e as KeyboardEvent)) inputSeen();
    },
    true,
  );
}

// ── Swipe left on a task item to tick it (again to untick) ─────────────────
// Leftward only (the app's drawer opens on rightward swipes). Task items are
// `touch-action: pan-y` (editor.css), so a horizontal move reaches us instead
// of the page; vertical moves still scroll.
let swipe: { li: HTMLElement; x: number; y: number; state: TaskSwipeState } | null = null;

host.addEventListener(
  "touchstart",
  (e) => {
    swipe = null;
    const t = e.touches[0];
    if (!t || e.touches.length > 1 || readOnly) return;
    const li = (e.target as HTMLElement | null)?.closest?.("li[data-item-type='task']") as HTMLElement | null;
    if (li) swipe = { li, x: t.clientX, y: t.clientY, state: "undecided" };
  },
  { passive: true },
);

host.addEventListener(
  "touchmove",
  (e) => {
    if (!swipe) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - swipe.x;
    const dy = t.clientY - swipe.y;
    swipe.state = taskSwipeMove(swipe.state, dx, dy);
    if (swipe.state !== "swiping") return;
    e.preventDefault();
    swipe.li.style.transition = "none";
    swipe.li.style.transform = document.documentElement.dataset.reduceMotion ? "" : `translateX(${taskSwipeShift(dx)}px)`;
  },
  { passive: false },
);

const endSwipe = (e: TouchEvent, cancelled: boolean) => {
  const s = swipe;
  swipe = null;
  if (!s || s.state !== "swiping") return;
  const t = e.changedTouches[0];
  const dx = t ? t.clientX - s.x : 0;
  // No caret move, no keyboard: this touch was a swipe.
  if (e.cancelable) e.preventDefault();
  s.li.style.transition = document.documentElement.dataset.reduceMotion ? "none" : "transform 180ms ease-out";
  s.li.style.transform = "";
  const v = view();
  if (!cancelled && v && taskSwipeCommits(s.state, dx)) toggleTaskItem(v, s.li, taskOpts);
};
host.addEventListener("touchend", (e) => endSwipe(e, false), { passive: false });
host.addEventListener("touchcancel", (e) => endSwipe(e, true), { passive: false });

// ── Horizontally scrollable regions, for the app's drawer gesture ──────────
// A wide table or code block scrolls sideways; a swipe that starts on one must
// scroll it, never open the drawer. Their on-screen rectangles go to the app
// whenever they change (load, edits, scrolling, resizing).
let lastRects = "";
let rectsQueued = false;
function sendRects(): void {
  rectsQueued = false;
  const rects: HScrollRect[] = [];
  host.querySelectorAll<HTMLElement>("table, pre, .tableWrapper").forEach((el) => {
    if (el.scrollWidth <= el.clientWidth + 1) return;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return;
    rects.push({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  });
  const key = JSON.stringify(rects);
  if (key === lastRects) return;
  lastRects = key;
  post({ type: "hscrollRects", rects });
}
function scheduleRects(): void {
  if (rectsQueued) return;
  rectsQueued = true;
  requestAnimationFrame(sendRects);
}
window.addEventListener("scroll", scheduleRects, { passive: true });
window.addEventListener("resize", scheduleRects);
new MutationObserver(scheduleRects).observe(host, { childList: true, subtree: true, characterData: true });

// The keyboard opening shrinks the WebView: keep the caret in view.
let resizeTimer: ReturnType<typeof setTimeout> | null = null;
window.addEventListener("resize", () => {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const v = view();
    if (v?.hasFocus()) v.dispatch(v.state.tr.scrollIntoView());
  }, 60);
});

function receive(raw: ToEditor | string): void {
  let msg: ToEditor;
  try {
    msg = typeof raw === "string" ? (JSON.parse(raw) as ToEditor) : raw;
  } catch {
    return;
  }
  switch (msg.type) {
    case "load":
      void load(msg);
      return;
    case "theme":
      applyTheme(msg.theme);
      return;
    case "command":
      if (msg.noteId === noteId) runCommand(msg.command);
      return;
    case "flush": {
      const markdown = msg.noteId === noteId ? flushNow() : null;
      post({ type: "flushed", noteId: msg.noteId, requestId: msg.requestId, markdown });
      return;
    }
    case "readOnly":
      if (msg.noteId === noteId) setReadOnly(msg.readOnly);
      return;
    case "blur":
      // Blur AND clear the selection: a selection left behind keeps Android's
      // Cut/Copy/Select all bar (and its handles) on screen over the drawer.
      // ProseMirror doesn't put it back while unfocused, so the keyboard stays
      // down until the user taps the note again.
      (document.activeElement as HTMLElement | null)?.blur();
      window.getSelection()?.removeAllRanges();
      return;
    case "focus":
      focusEnd();
      return;
    case "url": {
      const w = urlWaiters.get(msg.requestId);
      urlWaiters.delete(msg.requestId);
      w?.(msg.url);
      return;
    }
  }
}

window.__jn = { receive };
post({ type: "ready", version: BRIDGE_VERSION });
