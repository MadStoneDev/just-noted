// The message protocol between the app (React Native) and the editor running
// in its WebView (docs/mobile/PLAN.md §2). Types only, plus a version and a
// parser: imported by both sides, so it must not import Milkdown or anything
// that touches the DOM.
//
// Transport: editor → app with window.ReactNativeWebView.postMessage(JSON);
// app → editor by injecting `window.__jn.receive(<json>)`.
//
// Ordering matters and both directions preserve it: the editor always sends
// `inputSeen` BEFORE the `change` that input causes, so the app's
// decideEditorChange (packages/core) can tell the load re-serialisation from a
// real edit, exactly as the web does.

import type { ActiveState } from "./active-state";

/** Bump when a message changes shape. The app refuses a bundle with another version. */
export const BRIDGE_VERSION = 9;

export interface EditorTheme {
  scheme: "light" | "dark";
  /** CSS colour values, keyed by the app's theme token names. */
  colors: {
    canvas: string;
    ink: string;
    ink2: string;
    ink3: string;
    ink4: string;
    hairline: string;
    raised: string;
    raisedSoft: string;
    accentText: string;
    accentFill: string;
    accentTint: string;
    warnTint: string;
    /** The sync dot's amber (optional: older apps don't send it). */
    warn?: string;
  };
  /** Body text size in px (the web's default is 18). */
  fontSize: number;
  /** Space below the last line, in px (the formatting bar sits outside the WebView). */
  bottomInset: number;
  /** The OS's reduce-motion setting: no tick / strike / swipe animations. */
  reduceMotion?: boolean;
}

/**
 * The top of the note, drawn in the page above the text so it scrolls with
 * it: the shared banner, the title (large; editable for my own notes) and
 * the status line ("Synced · edited just now", with the sync dot). The app's
 * bar shows a small copy of the title once this one has scrolled under it
 * (`titleCollapsed`).
 */
export interface NoteHeader {
  /** The note the header is for (echoed in `titleInput` / `titleDone`). */
  noteId: string;
  title: string;
  /** Renaming allowed here (my own note). */
  editable: boolean;
  /** Shown when the title is empty. */
  placeholder: string;
  /** The shared banner's lines (empty: no banner). */
  banner: string[];
  /** The status line; dot null: none (a local note). */
  status: { text: string; dot: "green" | "grey" | "amber" | null; dotLabel: string } | null;
}

/** A horizontally scrollable region (wide table, code block), in WebView viewport px. */
export interface HScrollRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FormatCommand =
  | { name: "bold" | "italic" | "strike" | "code" | "link" | "paragraph" | "blockquote" | "codeBlock" | "hr" | "indent" | "outdent" | "undo" | "redo" | "lineBreak" | "checklist" }
  | { name: "heading"; level: 1 | 2 | 3 }
  | { name: "list"; kind: "bullet" | "ordered" | "task" };

/** Where the reader was in a note: restored when it opens again. */
export interface NoteViewState {
  /** Window scroll offset, px. */
  scrollY: number;
  /** The selection (ProseMirror positions); restored without opening the keyboard. */
  anchor: number;
  head: number;
}

/** The link the caret is in, for the app's link popover. */
export interface CaretLink {
  href: string;
  text: string;
  /** The link's line(s) on screen, WebView viewport px. */
  rect: HScrollRect;
}

/**
 * Live collaboration for a load (milestone e): the note's Yjs room on
 * Supabase Realtime, the same as the website's. The doc is loaded and saved
 * through the app (`collabLoad` / `collabSave`).
 */
export interface CollabConfig {
  /** The note id: the web's room key (`yjs:<id>`). */
  roomKey: string;
  /** Shown on this person's caret to others: the web's handle and colour (colorForUser). */
  user: { name: string; color: string };
  /**
   * `private`: join `yjs:<id>` as a private channel (the server's
   * NEXT_PUBLIC_PRIVATE_REALTIME, read from GET /api/v1/config), as the web does.
   */
  realtime: { url: string; apiKey: string; accessToken: string | null; private?: boolean };
  /**
   * While the doc can't be loaded: stay editable (the owner: its saves are
   * conflict-checked) or lock (a recipient).
   */
  editableWhileUnavailable: boolean;
  /**
   * The note's title as the app shows it: kept in step live with the room
   * (title-sync.ts). The app reports renames with `title`; the editor reports
   * a peer's with `title`.
   */
  title?: string;
}

/** A chat message's quote of the note: Yjs relative positions (base64) and the quoted text (the web's NoteAnchor). */
export interface ChatAnchor {
  relStart: string;
  relEnd: string;
  quote: string;
}

/** App → editor. */
export type ToEditor =
  | {
      type: "load";
      /** Identifies this load; every message about it echoes it back. */
      noteId: string;
      markdown: string;
      contentFormat: "markdown" | "html";
      readOnly: boolean;
      placeholder: string;
      /** Put the caret in the editor and open the keyboard (a new note). */
      focus: boolean;
      /** Where the reader was last time (scroll and caret), without the keyboard. */
      view?: NoteViewState | null;
      /** Live collaboration (the note is shared for editing). */
      collab?: CollabConfig | null;
    }
  /** The answer to `collabLoad`: the stored doc (null: none yet) and this device's unsynced doc states. */
  | { type: "collabLoaded"; noteId: string; requestId: string; ok: boolean; state: string | null; localStates: string[] }
  /** The answer to `collabSave`: the server's merged state, or null (offline: kept on the phone for later). */
  | { type: "collabSaved"; noteId: string; requestId: string; state: string | null }
  /** A refreshed access token for Realtime. */
  | { type: "setToken"; accessToken: string | null }
  /** Back online / in the foreground: re-exchange the doc with peers and save. */
  | { type: "wake" }
  /** The note as HTML (PDF and print): answered with `html`. */
  | { type: "exportHtml"; noteId: string; requestId: string }
  /** Chat: the selection as a quote (answered with `anchor`; null when nothing's selected or the note isn't live). */
  | { type: "captureAnchor"; noteId: string; requestId: string }
  /** Chat: select and scroll to a quote (answered with `anchorShown`). */
  | { type: "showAnchor"; noteId: string; requestId: string; anchor: ChatAnchor }
  /** The top of the note (null: none, e.g. nothing open). */
  | { type: "header"; header: NoteHeader | null }
  /** Live collaboration: this person renamed the note (sent as they type). */
  | { type: "title"; noteId: string; title: string }
  | { type: "command"; noteId: string; command: FormatCommand }
  | { type: "flush"; noteId: string; requestId: string }
  | { type: "theme"; theme: EditorTheme }
  | { type: "readOnly"; noteId: string; readOnly: boolean }
  | { type: "blur" }
  | { type: "focus" }
  /** The answer to an `askUrl`; url null when cancelled. */
  | { type: "url"; requestId: string; url: string | null }
  /** The link popover: change the caret's link (URL and text). */
  | { type: "linkEdit"; noteId: string; href: string; text: string }
  /** The link popover: remove the caret's link (its text stays). */
  | { type: "unlink"; noteId: string }
  /**
   * Speak into this note: put these words (plain text) where the caret was,
   * or at the end of the note if there was none, as one undo step. Answered
   * with `textInserted`.
   */
  | { type: "insertText"; noteId: string; requestId: string; text: string }
  /**
   * No answer to that `insertText` yet: what became of it? Answered with its
   * `textInserted` again if it has been done; if not, with ok false, and it
   * never will be.
   */
  | { type: "cancelInsert"; noteId: string; requestId: string }
  /**
   * Replace the whole note with this Markdown as a user edit (restoring a
   * version): reported as input, then sent back as a `change`, so it saves
   * like typing ("open never edits" still holds for plain opens).
   */
  | { type: "replaceContent"; noteId: string; markdown: string; contentFormat?: "markdown" | "html" };

/** Editor → app. */
export type FromEditor =
  /** The bundle has started and can take a `load`. */
  | { type: "ready"; version: number }
  /** The note is parsed and showing. */
  | { type: "loaded"; noteId: string }
  /**
   * The user is changing the text (typing, deleting, paste, IME, a format
   * command, a task checkbox). Sent before the `change` it causes.
   */
  | { type: "inputSeen"; noteId: string }
  /**
   * The note's Markdown after a change (sent within ~200 ms of the edit).
   * origin "remote": only other people's edits arrived (live collaboration),
   * so this device has nothing of its own to save. "reproject": the doc held
   * text the note's content doesn't yet; save it. Absent: a local edit.
   */
  | { type: "change"; noteId: string; markdown: string; origin?: "local" | "remote" | "reproject" }
  /** Load the note's Yjs doc (answer with `collabLoaded`). */
  | { type: "collabLoad"; noteId: string; requestId: string }
  /** Save the doc's full state (answer with `collabSaved`). */
  | { type: "collabSave"; noteId: string; requestId: string; state: string }
  /** The answer to `captureAnchor`. */
  | { type: "anchor"; noteId: string; requestId: string; anchor: ChatAnchor | null }
  /** The answer to `showAnchor`: false when the quoted text can't be found any more. */
  | { type: "anchorShown"; noteId: string; requestId: string; ok: boolean }
  /** The answer to `exportHtml`: the note's body as HTML (null: not that note). */
  | { type: "html"; noteId: string; requestId: string; html: string | null }
  /** The answer to `insertText`: false when the words didn't go in (another note is open, or it can't be edited). */
  | { type: "textInserted"; noteId: string; requestId: string; ok: boolean }
  /** Live collaboration: someone else in the room renamed the note (they save it): show it. */
  | { type: "title"; noteId: string; title: string }
  /** Collaboration status: binding, bound (live), or the doc can't be loaded (retrying). */
  | { type: "collabState"; noteId: string; state: "connecting" | "ready" | "unavailable" }
  /**
   * The answer to `flush`: any change not yet sent has been sent (as a
   * `change` before this message); markdown is the current text.
   */
  | { type: "flushed"; noteId: string; requestId: string; markdown: string | null }
  | { type: "selection"; noteId: string; active: ActiveState }
  | { type: "focus"; noteId: string }
  | { type: "blur"; noteId: string }
  | { type: "askUrl"; requestId: string; label: string }
  /** A task was ticked (tap or swipe): the app plays a light haptic. */
  | { type: "haptic"; style: "light" }
  /**
   * Where horizontally scrollable content is (sent when it changes, including
   * on scroll). A swipe starting there scrolls it and never opens the drawer.
   */
  | { type: "hscrollRects"; rects: HScrollRect[] }
  /** The caret entered a link (or it moved on screen), or left it (null). */
  | { type: "link"; noteId: string; link: CaretLink | null }
  /** Show / hide "Caps Lock looks to be on" (see caps-hint.ts). */
  | { type: "capsHint"; show: boolean }
  /** Scroll or caret moved (debounced): kept so the note reopens where it was. */
  | { type: "viewState"; noteId: string; view: NoteViewState }
  /** The person is renaming the note (the header's title, as they type). */
  | { type: "titleInput"; noteId: string; title: string }
  /** The title field got the focus (renaming starts). */
  | { type: "titleFocus"; noteId: string }
  /** Renaming ended (Done, or the field lost the focus): save it. */
  | { type: "titleDone"; noteId: string; title: string }
  /** The header's sync dot was tapped: the app opens its sync sheet. */
  | { type: "statusTap"; noteId: string }
  /** The large title has scrolled fully out of sight (true), or back (false). */
  | { type: "titleCollapsed"; collapsed: boolean }
  | { type: "error"; message: string };

const FROM_TYPES = new Set([
  "ready",
  "loaded",
  "inputSeen",
  "change",
  "flushed",
  "selection",
  "focus",
  "blur",
  "askUrl",
  "haptic",
  "hscrollRects",
  "link",
  "capsHint",
  "viewState",
  "collabLoad",
  "collabSave",
  "collabState",
  "title",
  "html",
  "anchor",
  "anchorShown",
  "textInserted",
  "titleInput",
  "titleFocus",
  "titleDone",
  "statusTap",
  "titleCollapsed",
  "error",
]);

/** Parse a message from the WebView; null for anything that isn't one of ours. */
export function parseFromEditor(data: string): FromEditor | null {
  try {
    const m = JSON.parse(data) as { type?: unknown };
    if (!m || typeof m !== "object" || typeof m.type !== "string" || !FROM_TYPES.has(m.type)) return null;
    return m as FromEditor;
  } catch {
    return null;
  }
}
