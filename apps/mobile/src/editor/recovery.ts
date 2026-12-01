// The editor's WebView can be killed by the OS (iOS ends the WKWebView content
// process under memory pressure, often in the background; Android's renderer
// can crash or be killed). PLAN.md §3 "What can't be matched one-to-one" #2.
//
// Nothing the editor handed over is lost: every change it posts is written to
// SQLite at once (applyEditorChange → the space's writeEdit, the
// write-ahead), so after a crash the WebView is remounted and the note is
// loaded again from the phone's copy (noteAfterRendererGone), unsynced text
// included, and its sync carries on from the outbox. Only typing not yet
// posted over the bridge when the renderer died is gone (under ~200 ms).
// Reloading is "open", never an edit (EditorSession), so it saves nothing.
//
// Pure, so it's tested (recovery.test.ts).
import type { CombinedNote } from "@justnoted/core";
import type { EditorSession } from "./editor-session";

/**
 * A `change` from the editor: if the session says it's an edit, write it now
 * (SQLite, then the outbox). Returns the note as the editor now holds it, or
 * null if nothing was written.
 */
export function applyEditorChange(
  session: EditorSession | null,
  loaded: CombinedNote | null,
  noteId: string,
  markdown: string,
  edit: (note: CombinedNote, markdown: string) => boolean,
): CombinedNote | null {
  if (!session || session.noteId !== noteId || !loaded || loaded.id !== noteId) return null;
  // Never an empty body for a note that had text, unless the person deleted
  // it here (typing / Backspace / cut seen since this load). A blanked editor
  // (a bad copy loaded into it) must never be saved over the real text.
  if (isBlankingWithoutInput(markdown, loaded.content, session.hadInput)) return null;
  if (session.change(markdown) !== "persist") return null;
  return edit(loaded, markdown) ? { ...loaded, content: markdown } : null;
}

/**
 * After the renderer died and the WebView is ready again: the note to load,
 * read from the phone's copy now (not what the editor held), so it has every
 * change written before the crash and anything synced meanwhile.
 */
export function noteAfterRendererGone(noteId: string | null, getNote: (id: string) => CombinedNote | null): CombinedNote | null {
  return noteId ? getNote(noteId) : null;
}

// "Crash the editor" (Settings → Testing): the open editor kills its own
// renderer, so the recovery can be tried on a phone.
const crashListeners = new Set<() => void>();

export function onEditorCrashRequest(cb: () => void): () => void {
  crashListeners.add(cb);
  return () => crashListeners.delete(cb);
}

export function crashEditorForTest(): void {
  for (const cb of crashListeners) cb();
}

/** An empty body replacing real text, with no input from the person in this editor session. */
export function isBlankingWithoutInput(markdown: string, previous: string | null | undefined, hadInput: boolean): boolean {
  return !markdown.trim() && !!(previous ?? "").trim() && !hadInput;
}
