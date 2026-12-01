// Restoring a version goes THROUGH the editor (PLAN.md (d)): the History
// screen asks, and the open editor replaces its text as a user edit
// (`replaceContent`: inputSeen, then a change), so it saves like typing and
// "open never edits" still holds for every plain open. If the editor isn't
// showing that note yet, the request waits until it is.
export interface RestoreRequest {
  noteId: string;
  content: string;
  contentFormat: "markdown" | "html";
}

let pending: RestoreRequest | null = null;
const listeners = new Set<() => void>();

export function requestRestore(r: RestoreRequest): void {
  pending = r;
  for (const l of listeners) l();
}

/** The editor takes the request for the note it shows (once). */
export function takeRestore(noteId: string | null): RestoreRequest | null {
  if (!pending || !noteId || pending.noteId !== noteId) return null;
  const r = pending;
  pending = null;
  return r;
}

export function onRestoreRequest(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
