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
export const BRIDGE_VERSION = 3;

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
  };
  /** Body text size in px (the web's default is 18). */
  fontSize: number;
  /** Space below the last line, in px (the formatting bar sits outside the WebView). */
  bottomInset: number;
  /** The OS's reduce-motion setting: no tick / strike / swipe animations. */
  reduceMotion?: boolean;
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
    }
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
  /** The note's Markdown after a change (sent within ~200 ms of the edit). */
  | { type: "change"; noteId: string; markdown: string }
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
