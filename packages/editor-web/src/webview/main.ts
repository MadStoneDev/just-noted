// The editor the mobile app runs in its WebView (docs/mobile/PLAN.md §2).
// Built into one self-contained HTML file by build.mjs; the app bundles that
// file, so nothing loads from the network and there's no white flash.
//
// Same editor as the website: Milkdown with the same presets and plugins, the
// same markdown-io options (so a note opened on the phone serialises exactly
// as on the web), the same paste / input-rule / code-block plugins and the
// same format commands. What's web-only stays out: the note-switch shortcuts,
// slash menu, link popover and docked toolbar (the app has a native bar).
// Live collaboration (Yjs over Supabase Realtime, the web's room) runs here
// too (./collab.ts); the app loads and saves the doc.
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
import { collab } from "@milkdown/plugin-collab";
import { redo as liveRedo, undo as liveUndo, ySyncPluginKey, yUndoPluginKey } from "y-prosemirror";
import { closeHistory } from "@milkdown/prose/history";
import { CollabBinding, setRealtimeToken, type CollabLoadAnswer } from "./collab";
import { $prose, callCommand } from "@milkdown/utils";
import { parserCtx } from "@milkdown/core";
import { Plugin, PluginKey, TextSelection } from "@milkdown/prose/state";
import { DOMSerializer } from "@milkdown/prose/model";
import type { Node as ProseNode } from "@milkdown/prose/model";
import type { EditorView } from "@milkdown/prose/view";
import { EDITING_INPUT_EVENTS, isEditingInputEvent } from "@justnoted/core/editor-save-decision";
import { cleanCorruptedMarkdown, trimTrailingEmptyLines, markdownStringifyOptions, emptyLineMarker } from "../markdown-io";
import { highlight } from "../highlight-plugin";
import {
  markdownPaste,
  keyboardMarkdownInsert,
  codeBlockEscape,
  inputRuleUndo,
  softBreak,
  listKeys,
  taskCheckbox,
  showTaskSwipe,
  taskItemPos,
  toggleTaskItem,
  toggleTaskItemAt,
} from "../plugins";
import { taskSwipeCommits, taskSwipeMove, taskSwipeShift, type TaskSwipeState } from "../task-swipe";
import { htmlToMarkdown } from "../html-to-markdown";
import { computeActive, createFormatActions, type ActiveState } from "../format-commands";
import { capsLockHint } from "../caps-hint";
import { insertWordsTr } from "../insert-text";
import { linkAtSelection, unlinkTr, updateLinkTr } from "../link-at-caret";
import { BRIDGE_VERSION, type CollabConfig, type CaretLink, type NoteViewState, type EditorTheme, type FormatCommand, type FromEditor, type HScrollRect, type NoteHeader, type ToEditor } from "../bridge";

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
/** Live collaboration for the open note, when it's shared for editing. */
let binding: CollabBinding | null = null;
/** Locked while a recipient's doc can't be loaded (collab.ts). */
let collabLocked = false;
/** The caret has been in this note since it opened (or was put back where it was): spoken words go there. */
let hasCaret = false;
/** The app was last told the text has the focus (its formatting bar is up). */
let focusSaid = false;
// Since the last `change`: did this device edit, or did only peers' edits arrive?
let localDirty = false;
let remoteDirty = false;
function takeOrigin(): "local" | "remote" {
  const o = localDirty || !remoteDirty ? "local" : "remote";
  localDirty = false;
  remoteDirty = false;
  return o;
}

// Requests to the app (collab load / save), answered by id.
const collabWaiters = new Map<string, (m: Extract<ToEditor, { type: "collabLoaded" | "collabSaved" }>) => void>();
let collabSeq = 0;
function ask<T extends "collabLoaded" | "collabSaved">(
  msg: { type: "collabLoad" | "collabSave"; noteId: string; state?: string },
  timeoutMs: number,
): Promise<Extract<ToEditor, { type: T }> | null> {
  const requestId = `c${++collabSeq}`;
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      collabWaiters.delete(requestId);
      resolve(null);
    }, timeoutMs);
    collabWaiters.set(requestId, (m) => {
      clearTimeout(t);
      collabWaiters.delete(requestId);
      resolve(m as Extract<ToEditor, { type: T }>);
    });
    post(msg.type === "collabLoad" ? { type: "collabLoad", noteId: msg.noteId, requestId } : { type: "collabSave", noteId: msg.noteId, requestId, state: msg.state! });
  });
}

// Classifies each doc change: y-prosemirror marks the ones it applies from the
// shared doc (peers' edits, the seed, binding) with isChangeOrigin.
const changeOrigin = $prose(
  () =>
    new Plugin({
      key: new PluginKey("JN_CHANGE_ORIGIN"),
      appendTransaction: (trs) => {
        for (const tr of trs) {
          if (!tr.docChanged) continue;
          // A plugin's follow-up (trailing paragraph, …) belongs to the transaction it answers.
          const root = (tr.getMeta("appendedTransaction") as typeof tr | undefined) ?? tr;
          const y = root.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
          // (Undo on a live note comes back through the shared doc too, but it's this person's edit.)
          if (y?.isChangeOrigin && !y.isUndoRedoOperation) remoteDirty = true;
          else {
            localDirty = true;
            // Not bound to the shared doc yet (still connecting): kept, to merge in on binding.
            binding?.noteLocal(tr);
          }
        }
        return null;
      },
    }),
);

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
  return trimTrailingEmptyLines(cleanCorruptedMarkdown(actuallyMarkdown ? content : htmlToMarkdown(content)));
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
          update: (v: EditorView) => {
            reportSelection(v);
            reportLink(v);
            scheduleViewState();
          },
        };
      },
    }),
);

// ── Ticking a task keeps the note exactly where it is ─────────────────────
// A tap on a checkbox while the editor has focus (keyboard up, or put away
// with Back) makes Android's WebView ask for the keyboard again, and asking
// scrolls the caret into view: the note jumped to wherever the caret was,
// often near the top, though the tap itself never moved the caret. Nothing in
// the page asks for that scroll, so it can't be stopped at its source: for a
// moment after a tick, any scroll the reader didn't make is put back.
// (Releases early on the reader's next touch.)
const TICK_HOLD_MS = 1000;
let scrollHold: { y: number; until: number } | null = null;
function holdScroll(): void {
  scrollHold = { y: window.scrollY, until: Date.now() + TICK_HOLD_MS };
}
function scrollHeld(): boolean {
  if (scrollHold && Date.now() > scrollHold.until) scrollHold = null;
  return !!scrollHold;
}
window.addEventListener(
  "scroll",
  () => {
    if (!scrollHeld() || Math.abs(window.scrollY - scrollHold!.y) < 1) return;
    window.scrollTo(0, scrollHold!.y);
  },
  { passive: true },
);
// A new touch is the reader's own: it may scroll. (Capture: ahead of the
// checkbox's handler, which starts a new hold if this touch ticks.)
window.addEventListener("touchstart", () => (scrollHold = null), { capture: true, passive: true });

const taskOpts = {
  onBeforeEdit: () => {
    holdScroll();
    inputSeen();
  },
  onToggled: (_checked: boolean, from: number) => {
    post({ type: "haptic", style: "light" });
    const v = view();
    if (v) caretToTickedTask(v, from);
  },
};

// With the keyboard up and the caret scrolled out of sight, the WebView's
// scroll to the caret (above) still starts before the hold puts it back: a
// flicker. So the caret comes to the end of the task just ticked: then
// there's nothing to scroll to. A caret already in sight stays where it is.
function caretToTickedTask(v: EditorView, from: number): void {
  if (!v.hasFocus()) return;
  try {
    const c = v.coordsAtPos(v.state.selection.head);
    if (c.bottom > 0 && c.top < window.innerHeight) return;
    const item = v.state.doc.nodeAt(from);
    const first = item?.firstChild;
    if (!item || !first || !first.isTextblock) return;
    const end = from + 1 + first.nodeSize - 1;
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, end)).setMeta("addToHistory", false));
  } catch {}
}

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

// ── The link popover (drawn by the app; the link is found here) ───────────
let lastLink = "";
function reportLink(v: EditorView | null = view()): void {
  if (!noteId) return;
  let link: CaretLink | null = null;
  if (v && !readOnly && v.hasFocus()) {
    const found = linkAtSelection(v.state);
    if (found) {
      try {
        const a = v.coordsAtPos(found.from, 1);
        const b = v.coordsAtPos(found.to, -1);
        const top = Math.min(a.top, b.top);
        const bottom = Math.max(a.bottom, b.bottom);
        const left = Math.min(a.left, b.left);
        const right = Math.max(a.right, b.right);
        link = { href: found.href, text: found.text, rect: { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) } };
      } catch {}
    }
  }
  const key = JSON.stringify(link);
  if (key === lastLink) return;
  lastLink = key;
  post({ type: "link", noteId, link });
}

// ── Where the reader is (scroll + caret), so the note reopens there ───────
let viewTimer: ReturnType<typeof setTimeout> | null = null;
let lastView = "";
function currentViewState(): NoteViewState | null {
  const v = view();
  if (!v || !noteId) return null;
  return { scrollY: Math.round(window.scrollY), anchor: v.state.selection.anchor, head: v.state.selection.head };
}
function scheduleViewState(): void {
  if (viewTimer) clearTimeout(viewTimer);
  viewTimer = setTimeout(sendViewState, 400);
}
function sendViewState(): void {
  viewTimer = null;
  const st = currentViewState();
  if (!st || !noteId) return;
  const key = JSON.stringify(st);
  if (key === lastView) return;
  lastView = key;
  post({ type: "viewState", noteId, view: st });
}

function restoreView(v: EditorView, st: NoteViewState): void {
  try {
    const max = v.state.doc.content.size;
    const clamp = (n: number) => Math.max(0, Math.min(max, Math.floor(n)));
    const sel = TextSelection.between(v.state.doc.resolve(clamp(st.anchor)), v.state.doc.resolve(clamp(st.head)));
    // State only: no focus, so the keyboard stays down.
    v.dispatch(v.state.tr.setSelection(sel).setMeta("addToHistory", false));
    hasCaret = true;
  } catch {}
  const y = Math.max(0, st.scrollY);
  // After layout (and again once fonts settle), so the note is tall enough.
  // (The second try only if nobody has scrolled since the first.)
  let settled = -1;
  requestAnimationFrame(() => {
    window.scrollTo(0, y);
    settled = window.scrollY;
  });
  setTimeout(() => {
    if (window.scrollY === settled && settled !== y) window.scrollTo(0, y);
  }, 120);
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
        post({ type: "change", noteId: noteId!, markdown, origin: takeOrigin() });
      }
      return markdown;
    });
  } catch {
    return null;
  }
}

async function load(msg: Extract<ToEditor, { type: "load" }>): Promise<void> {
  const seq = ++loadSeq;
  // Leaving the previous note: send its last keystrokes (and where it was) first.
  flushNow();
  if (viewTimer) sendViewState();
  if (lastLink !== "" && lastLink !== "null" && noteId) post({ type: "link", noteId, link: null });
  lastLink = "";
  lastView = "";
  const old = editor;
  const oldBinding = binding;
  binding = null;
  collabLocked = false;
  hasCaret = false;
  localDirty = false;
  remoteDirty = false;
  oldBinding?.destroy();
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
        editable: () => !readOnly && !collabLocked,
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
          post({ type: "change", noteId: id, markdown, origin: takeOrigin() });
        })
        .focus(() => {
          hasCaret = true;
          focusSaid = true;
          post({ type: "focus", noteId: id });
        })
        .blur(() => {
          focusSaid = false;
          post({ type: "blur", noteId: id });
        });
    })
    .use(commonmark)
    .use(gfm)
    .use(emptyLineMarker)
    .use(highlight)
    .use(listener)
    .use(history)
    .use(markdownPaste)
    .use(keyboardMarkdownInsert)
    .use(capsLockHint((show) => post({ type: "capsHint", show })))
    .use(clipboard)
    .use(trailing)
    .use(indent)
    .use(cursor)
    .use(codeBlockEscape)
    .use(inputRuleUndo)
    .use(listKeys)
    .use(softBreak)
    .use(taskCheckbox(taskOpts))
    .use(collab)
    .use(changeOrigin)
    .use(seedEmittedDoc);

  const created = await made.create();
  if (seq !== loadSeq) {
    await created.destroy().catch(() => {});
    return;
  }
  editor = created;
  noteId = id;
  post({ type: "loaded", noteId: id });
  if (msg.collab) startCollab(created, id, msg.collab, initial);
  scheduleRects();
  if (msg.view && !msg.focus) {
    const v = view();
    if (v) restoreView(v, msg.view);
  }
  if (msg.focus && !readOnly) focusEnd();
}

function startCollab(ed: Editor, id: string, cfg: CollabConfig, initial: string): void {
  const current = () => editor === ed && noteId === id;
  binding = new CollabBinding(ed, cfg, initial, {
    load: async (): Promise<CollabLoadAnswer> => {
      const r = await ask<"collabLoaded">({ type: "collabLoad", noteId: id }, 20_000);
      if (!r || !r.ok) return { ok: false };
      return { ok: true, state: r.state, localStates: r.localStates ?? [] };
    },
    // Always sent, even after another note opened: it's the closing note's last doc state.
    save: async (state) => {
      const r = await ask<"collabSaved">({ type: "collabSave", noteId: id, state }, 20_000);
      return r?.state ?? null;
    },
    onState: (state) => {
      if (current()) post({ type: "collabState", noteId: id, state });
    },
    setLocked: (locked) => {
      if (!current()) return;
      collabLocked = locked;
      view()?.setProps({ editable: () => !readOnly && !collabLocked });
    },
    remoteSettled: () => {
      if (!current()) return;
      try {
        ed.action((ctx) => {
          const doc = ctx.get(editorViewCtx).state.doc;
          if (emittedDoc?.eq(doc)) return;
          emittedDoc = doc;
          // Typing of our own since the last change: send it as local (it's an edit).
          const localWasDirty = localDirty;
          const origin = takeOrigin();
          post({ type: "change", noteId: id, markdown: ctx.get(serializerCtx)(doc), origin: origin === "local" && !localWasDirty ? "remote" : origin });
        });
      } catch {}
    },
    remoteTitle: (title) => {
      if (current()) post({ type: "title", noteId: id, title });
    },
    reproject: () => {
      if (!current()) return;
      try {
        ed.action((ctx) => {
          const doc = ctx.get(editorViewCtx).state.doc;
          emittedDoc = doc;
          localDirty = false;
          remoteDirty = false;
          post({ type: "change", noteId: id, markdown: ctx.get(serializerCtx)(doc), origin: "reproject" });
        });
      } catch {}
    },
  });
}

function focusEnd(): void {
  const v = view();
  if (!v) return;
  v.focus();
}

/**
 * The caret as it is on the page, into the editor. It's told of a moved caret
 * a moment late (WebKit: over 100 ms), and spoken words go in where it last was.
 */
function takeCaret(): void {
  const v = view();
  const dom = window.getSelection();
  if (!v || !v.hasFocus() || !dom?.anchorNode || !dom.focusNode || !v.dom.contains(dom.anchorNode) || !v.dom.contains(dom.focusNode)) return;
  try {
    const at = [v.posAtDOM(dom.anchorNode, dom.anchorOffset), v.posAtDOM(dom.focusNode, dom.focusOffset)];
    const { anchor, head } = v.state.selection;
    if (v.state.selection instanceof TextSelection && (at[0] !== anchor || at[1] !== head)) {
      v.dispatch(v.state.tr.setSelection(TextSelection.between(v.state.doc.resolve(at[0]), v.state.doc.resolve(at[1]))));
    }
  } catch {
    // Not a place in the text: the last one known stands.
  }
}

function setReadOnly(value: boolean): void {
  readOnly = value;
  const v = view();
  v?.setProps({ editable: () => !readOnly && !collabLocked });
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
      undoRedo(c.name);
      return;
  }
}

/** The shared doc's undo manager, while the note is live (null otherwise). */
function liveUndoManager(v: EditorView): { stopCapturing(): void } | null {
  return (yUndoPluginKey.getState(v.state) as { undoManager?: { stopCapturing(): void } } | undefined)?.undoManager ?? null;
}

/**
 * Undo / redo. On a live note it goes through the shared doc, which takes
 * back only this person's edits. The editor's own history can't: a peer's
 * edit redraws the note under it, and Undo then did nothing.
 */
function undoRedo(which: "undo" | "redo"): void {
  const v = view();
  if (!v || !editor) return;
  inputSeen();
  try {
    if (liveUndoManager(v)) {
      (which === "undo" ? liveUndo : liveRedo)(v.state);
      // It arrives as a shared-doc change, which the change listener skips: report it here.
      flushNow();
    } else editor.action(callCommand(which === "undo" ? undoCommand.key : redoCommand.key));
  } catch {}
}

/** What became of each `insertText` (or `cancelInsert`), by request. */
const insertAnswers = new Map<string, boolean>();

/** Spoken words into the note (insert-text.ts), as one undo step of their own. */
function insertText(words: string): boolean {
  const v = view();
  if (!v || readOnly || collabLocked) return false;
  let inserted = false;
  try {
    const tr = insertWordsTr(v.state, words, hasCaret);
    if (!tr) return false;
    inputSeen();
    const live = liveUndoManager(v);
    // Not joined to the typing before it…
    live?.stopCapturing();
    v.dispatch(closeHistory(tr).scrollIntoView());
    inserted = true;
    // …nor to the typing after it.
    liveUndoManager(v)?.stopCapturing();
    v.dispatch(closeHistory(v.state.tr));
    hasCaret = true;
  } catch (e) {
    post({ type: "error", message: `insertText: ${String(e)}` });
    // The words may already be in: only say no if they aren't.
    if (!inserted) return false;
  }
  flushNow();
  return true;
}

// Real input, in the capture phase: ahead of ProseMirror's handlers, so ahead
// of the change they emit. On Android, Gboard's keydown is "Unidentified"
// (not counted); its beforeinput / compositionstart are.
for (const t of EDITING_INPUT_EVENTS) {
  host.addEventListener(
    t,
    (e) => {
      if (readOnly || !isEditingInputEvent(e as KeyboardEvent)) return;
      inputSeen();
      // Being typed in, so it has the focus, whatever was last said: a blur
      // with no focus after it (the app left and come back to) had the
      // keyboard up with no formatting bar.
      if (noteId && !focusSaid && view()?.hasFocus()) {
        hasCaret = true;
        focusSaid = true;
        post({ type: "focus", noteId });
      }
    },
    true,
  );
}

// ── Swipe left on a task item to tick it (again to untick) ─────────────────
// Leftward only (the app's drawer opens on rightward swipes). Task items are
// `touch-action: pan-y` (editor.css), so a horizontal move reaches us instead
// of the page; vertical moves still scroll.
//
// The rest of the touch is listened for on the element the touch started on:
// the browser sends a touch's touchmove / touchend to that element even if
// it has left the document (a remote update redrawing the note), where a
// listener higher up would never hear them. The item follows the finger as a
// ProseMirror decoration (showTaskSwipe), never a style set by hand, which
// ProseMirror would undo by redrawing the item under the finger (I4).
let swipe: { li: HTMLElement; target: EventTarget; pos: number; x: number; y: number; state: TaskSwipeState } | null = null;

const SETTLE_MS = 180;
let settleTimer: ReturnType<typeof setTimeout> | null = null;

function onSwipeMove(e: Event) {
  const s = swipe;
  const t = (e as TouchEvent).touches[0];
  if (!s || !t) return;
  const dx = t.clientX - s.x;
  const dy = t.clientY - s.y;
  s.state = taskSwipeMove(s.state, dx, dy);
  if (s.state !== "swiping") {
    if (s.state === "ignored") stopListening(s.target);
    return;
  }
  if (e.cancelable) e.preventDefault();
  const v = view();
  if (v && !document.documentElement.dataset.reduceMotion) {
    showTaskSwipe(v, s.pos, `transform: translateX(${taskSwipeShift(dx)}px); transition: none`);
  }
}

function onSwipeEnd(e: Event) {
  const s = swipe;
  swipe = null;
  if (!s) return;
  stopListening(s.target);
  if (s.state !== "swiping") return;
  const cancelled = e.type === "touchcancel";
  const t = (e as TouchEvent).changedTouches[0];
  const dx = t ? t.clientX - s.x : 0;
  // No caret move, no keyboard: this touch was a swipe.
  if (e.cancelable) e.preventDefault();
  const v = view();
  if (!v) return;
  const reduce = !!document.documentElement.dataset.reduceMotion;
  // Slide back, then drop the decoration.
  showTaskSwipe(v, s.pos, reduce ? null : `transform: translateX(0); transition: transform ${SETTLE_MS}ms ease-out`);
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    const cur = view();
    if (cur && !swipe) showTaskSwipe(cur, null, null);
  }, SETTLE_MS + 20);
  if (!cancelled && taskSwipeCommits(s.state, dx)) {
    // The item as it is now (normally the same element; by position if it was redrawn).
    if (s.li.isConnected) toggleTaskItem(v, s.li, taskOpts);
    else toggleTaskItemAt(v, s.pos, taskOpts);
  }
}

function stopListening(target: EventTarget) {
  target.removeEventListener("touchmove", onSwipeMove);
  target.removeEventListener("touchend", onSwipeEnd);
  target.removeEventListener("touchcancel", onSwipeEnd);
}

host.addEventListener(
  "touchstart",
  (e) => {
    if (swipe) stopListening(swipe.target);
    swipe = null;
    const t = e.touches[0];
    if (!t || e.touches.length > 1 || readOnly || !e.target) return;
    const li = (e.target as HTMLElement | null)?.closest?.("li[data-item-type='task']") as HTMLElement | null;
    const v = view();
    if (!li || !v) return;
    const pos = taskItemPos(v, li);
    if (pos === null) return;
    swipe = { li, target: e.target, pos, x: t.clientX, y: t.clientY, state: "undecided" };
    e.target.addEventListener("touchmove", onSwipeMove, { passive: false });
    e.target.addEventListener("touchend", onSwipeEnd, { passive: false });
    e.target.addEventListener("touchcancel", onSwipeEnd, { passive: false });
  },
  { passive: true },
);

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
    // Not while a tick holds the note still (the keyboard it brought back is no reason to move).
    if (v?.hasFocus() && !scrollHeld()) v.dispatch(v.state.tr.scrollIntoView());
  }, 60);
});

function replaceContent(content: string, contentFormat: "markdown" | "html" = "markdown"): void {
  const markdown = toEditorMarkdown(content, contentFormat);
  const v = view();
  if (!v || !editor || readOnly) return;
  inputSeen();
  try {
    const doc = editor.action((ctx) => ctx.get(parserCtx)(markdown));
    if (!doc) return;
    v.dispatch(v.state.tr.replaceWith(0, v.state.doc.content.size, doc.content).scrollIntoView());
  } catch (e) {
    post({ type: "error", message: `replaceContent: ${String(e)}` });
    return;
  }
  flushNow();
}

// Going to the background (Home, app switcher, screen off): Android pauses the
// WebView soon after, and a `flush` from the app may not be answered until
// the app is back. Hand over the last keystrokes now, on our own.
function onHidden(): void {
  flushNow();
  // The doc's latest state to the app (kept in SQLite) before the WebView pauses.
  binding?.persistNow();
  if (viewTimer) sendViewState();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") onHidden();
});
window.addEventListener("pagehide", onHidden);
window.addEventListener("blur", onHidden);
window.addEventListener("scroll", () => {
  scheduleViewState();
  if (lastLink !== "" && lastLink !== "null") reportLink();
}, { passive: true });

// ── The top of the note: banner, title, status line (bridge.ts NoteHeader) ──
// In the page, so it scrolls with the text exactly; the app's bar fades in a
// small copy of the title once this one has gone under it (titleCollapsed).
const headEl = document.getElementById("head") as HTMLElement;
const bannerEl = document.getElementById("banner") as HTMLElement;
const titleEl = document.getElementById("title") as HTMLTextAreaElement;
const titleRoEl = document.getElementById("title-ro") as HTMLElement;
const statusEl = document.getElementById("status") as HTMLElement;
const dotEl = document.getElementById("dot") as HTMLButtonElement;
const statusTextEl = document.getElementById("status-text") as HTMLElement;
let header: NoteHeader | null = null;
/** The note the title field is renaming (its edits and its "done" go to this one). */
let titleNoteId = "";

function sizeTitle(): void {
  if (titleEl.hidden) return;
  titleEl.style.height = "auto";
  titleEl.style.height = `${titleEl.scrollHeight}px`;
}

function setHeader(h: NoteHeader | null): void {
  // Another note while renaming this one: finish the rename first (blur → titleDone).
  if (document.activeElement === titleEl && (!h || !h.editable || h.noteId !== titleNoteId)) titleEl.blur();
  header = h;
  headEl.hidden = !h;
  if (h) {
    bannerEl.hidden = h.banner.length === 0;
    bannerEl.replaceChildren(
      ...h.banner.map((line) => {
        const d = document.createElement("div");
        d.textContent = line;
        return d;
      }),
    );
    titleEl.hidden = !h.editable;
    titleRoEl.hidden = h.editable;
    if (h.editable) {
      // Never under the person's fingers: the field is theirs while it has the focus.
      if (document.activeElement !== titleEl && titleEl.value !== h.title) titleEl.value = h.title;
      titleNoteId = h.noteId;
      titleEl.placeholder = h.placeholder;
    } else {
      titleRoEl.textContent = h.title || h.placeholder;
      titleRoEl.classList.toggle("empty", !h.title);
    }
    statusEl.hidden = !h.status;
    if (h.status) {
      statusTextEl.textContent = h.status.text;
      dotEl.hidden = !h.status.dot;
      if (h.status.dot) {
        dotEl.dataset.tone = h.status.dot;
        dotEl.setAttribute("aria-label", h.status.dotLabel);
      }
    }
  }
  sizeTitle();
  checkCollapsed();
}

titleEl.addEventListener("focus", () => {
  if (titleNoteId) post({ type: "titleFocus", noteId: titleNoteId });
});
titleEl.addEventListener("input", () => {
  // One line of text, however it wraps (a pasted newline becomes a space).
  if (/[\r\n]/.test(titleEl.value)) {
    const at = titleEl.selectionStart;
    titleEl.value = titleEl.value.replace(/\r?\n|\r/g, " ");
    titleEl.setSelectionRange(at, at);
  }
  sizeTitle();
  if (titleNoteId) post({ type: "titleInput", noteId: titleNoteId, title: titleEl.value });
});
titleEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    titleEl.blur();
  }
});
titleEl.addEventListener("blur", () => {
  if (titleNoteId) post({ type: "titleDone", noteId: titleNoteId, title: titleEl.value });
});
dotEl.addEventListener("click", () => {
  if (header) post({ type: "statusTap", noteId: header.noteId });
});

let collapsed = false;
let collapseQueued = false;
function checkCollapsed(): void {
  collapseQueued = false;
  const el = !header ? null : header.editable ? titleEl : titleRoEl;
  const now = !!el && el.getBoundingClientRect().bottom <= 0;
  if (now === collapsed) return;
  collapsed = now;
  post({ type: "titleCollapsed", collapsed: now });
}
function scheduleCollapsed(): void {
  if (collapseQueued) return;
  collapseQueued = true;
  requestAnimationFrame(checkCollapsed);
}
window.addEventListener("scroll", scheduleCollapsed, { passive: true });
window.addEventListener("resize", () => {
  sizeTitle();
  scheduleCollapsed();
});
// Fonts settling change the title's height.
void document.fonts?.ready.then(() => {
  sizeTitle();
  scheduleCollapsed();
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
    case "header":
      setHeader(msg.header);
      return;
    case "command":
      if (msg.noteId === noteId) runCommand(msg.command);
      return;
    case "title":
      if (msg.noteId === noteId) binding?.setTitle(msg.title);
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
      takeCaret();
      (document.activeElement as HTMLElement | null)?.blur();
      window.getSelection()?.removeAllRanges();
      return;
    case "focus":
      focusEnd();
      return;
    case "linkEdit":
    case "unlink": {
      if (msg.noteId !== noteId || readOnly) return;
      const v = view();
      const link = v ? linkAtSelection(v.state) : null;
      if (!v || !link) return;
      const tr = msg.type === "unlink" ? unlinkTr(v.state, link) : updateLinkTr(v.state, link, msg.href, msg.text);
      if (!tr) return;
      inputSeen();
      v.dispatch(tr);
      reportLink(v);
      return;
    }
    case "replaceContent":
      if (msg.noteId === noteId) replaceContent(msg.markdown, msg.contentFormat);
      return;
    case "insertText": {
      // Once per request: a cancelled one is never done, a repeated one isn't done twice.
      const ok = insertAnswers.get(msg.requestId) ?? (msg.noteId === noteId && insertText(msg.text));
      insertAnswers.set(msg.requestId, ok);
      post({ type: "textInserted", noteId: msg.noteId, requestId: msg.requestId, ok });
      return;
    }
    case "cancelInsert": {
      const ok = insertAnswers.get(msg.requestId) ?? false;
      insertAnswers.set(msg.requestId, ok);
      post({ type: "textInserted", noteId: msg.noteId, requestId: msg.requestId, ok });
      return;
    }
    case "collabLoaded":
    case "collabSaved":
      collabWaiters.get(msg.requestId)?.(msg);
      return;
    case "setToken":
      setRealtimeToken(msg.accessToken);
      return;
    case "wake":
      binding?.wake();
      return;
    case "exportHtml": {
      let html: string | null = null;
      const v = msg.noteId === noteId ? view() : null;
      if (v) {
        try {
          const box = document.createElement("div");
          box.appendChild(DOMSerializer.fromSchema(v.state.schema).serializeFragment(v.state.doc.content));
          html = box.innerHTML;
        } catch {}
      }
      post({ type: "html", noteId: msg.noteId, requestId: msg.requestId, html });
      return;
    }
    case "captureAnchor": {
      const anchor = msg.noteId === noteId ? (binding?.captureAnchor() ?? null) : null;
      post({ type: "anchor", noteId: msg.noteId, requestId: msg.requestId, anchor });
      return;
    }
    case "showAnchor": {
      const ok = msg.noteId === noteId ? (binding?.scrollToAnchor(msg.anchor) ?? false) : false;
      post({ type: "anchorShown", noteId: msg.noteId, requestId: msg.requestId, ok });
      return;
    }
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
