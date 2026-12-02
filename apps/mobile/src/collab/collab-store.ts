// Where a collaborative note's Yjs doc lives on the phone (milestone e): in the
// account's SQLite `meta`, so a shared note opens and can be edited offline,
// and offline edits merge into everyone's doc on reconnect.
//
//   collab:server:<noteId>  the last doc state the server answered with
//   collab:doc:<noteId>     the editor's latest full doc state (what a queued
//                           content save sends as collabState, so the server
//                           merges the doc instead of making a conflicted copy)
//   collab:pending          the notes whose latest doc state hasn't reached
//                           the server yet, with how to address each one
//
// Every state is a full Yjs state (Y.encodeStateAsUpdate), so the newest one
// supersedes older ones: there is never more than one pending state per note.
// Pure (a meta store is passed in), so it's tested.

export interface MetaStore {
  getMeta(key: string): string | null;
  setMeta(key: string, value: string | null): void;
}

/** The owner's note id, or a recipient's share shortcode. */
export type CollabTarget = { noteId: string } | { shortcode: string };

const serverKey = (noteId: string) => `collab:server:${noteId}`;
export const docKey = (noteId: string) => `collab:doc:${noteId}`;
const PENDING = "collab:pending";

type Pending = Record<string, CollabTarget>;

function readPending(store: MetaStore): Pending {
  try {
    const raw = store.getMeta(PENDING);
    const p = raw ? (JSON.parse(raw) as Pending) : {};
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

export function serverState(store: MetaStore, noteId: string): string | null {
  return store.getMeta(serverKey(noteId));
}

export function rememberServerState(store: MetaStore, noteId: string, state: string): void {
  store.setMeta(serverKey(noteId), state);
}

/** The editor's latest doc state (for a queued content save's collabState). */
export function latestDocState(store: MetaStore, noteId: string): string | null {
  return store.getMeta(docKey(noteId));
}

/** The editor saved its doc: kept, and pending until the server has it. */
export function recordLocalState(store: MetaStore, noteId: string, target: CollabTarget, state: string): void {
  store.setMeta(docKey(noteId), state);
  const p = readPending(store);
  p[noteId] = target;
  store.setMeta(PENDING, JSON.stringify(p));
}

/** This note's doc states the server may not have (merged into the doc as it loads). */
export function pendingStates(store: MetaStore, noteId: string): string[] {
  if (!(noteId in readPending(store))) return [];
  const s = store.getMeta(docKey(noteId));
  return s ? [s] : [];
}

export function pendingNotes(store: MetaStore): { noteId: string; target: CollabTarget }[] {
  return Object.entries(readPending(store)).map(([noteId, target]) => ({ noteId, target }));
}

/**
 * The server took `sent` (and answered with `merged`): no longer pending,
 * unless the editor saved a newer state meanwhile.
 */
export function landed(store: MetaStore, noteId: string, sent: string, merged: string | null): void {
  if (merged) rememberServerState(store, noteId, merged);
  if (store.getMeta(docKey(noteId)) !== sent) return;
  const p = readPending(store);
  if (!(noteId in p)) return;
  delete p[noteId];
  store.setMeta(PENDING, JSON.stringify(p));
}

/** The note stopped being collaborative (or access went): forget its doc here. */
export function forget(store: MetaStore, noteId: string): void {
  store.setMeta(serverKey(noteId), null);
  store.setMeta(docKey(noteId), null);
  const p = readPending(store);
  if (noteId in p) {
    delete p[noteId];
    store.setMeta(PENDING, JSON.stringify(p));
  }
}
