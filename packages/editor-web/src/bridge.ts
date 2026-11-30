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
export const BRIDGE_VERSION = 1;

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
  /** Bottom padding in px, so the last line can scroll above the formatting bar. */
  bottomInset: number;
}

export type FormatCommand =
  | { name: "bold" | "italic" | "strike" | "code" | "link" | "paragraph" | "blockquote" | "codeBlock" | "hr" | "indent" | "outdent" | "undo" | "redo" }
  | { name: "heading"; level: 1 | 2 | 3 }
  | { name: "list"; kind: "bullet" | "ordered" | "task" };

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
    }
  | { type: "command"; noteId: string; command: FormatCommand }
  | { type: "flush"; noteId: string; requestId: string }
  | { type: "theme"; theme: EditorTheme }
  | { type: "readOnly"; noteId: string; readOnly: boolean }
  | { type: "blur" }
  | { type: "focus" }
  /** The answer to an `askUrl`; url null when cancelled. */
  | { type: "url"; requestId: string; url: string | null };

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
