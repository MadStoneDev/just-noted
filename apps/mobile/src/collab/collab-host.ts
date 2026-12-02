// The app's side of the editor's collab bridge (milestone e): answers the
// WebView's `collabLoad` / `collabSave` through /api/v1/collab, keeping the
// doc in SQLite (collab-store.ts) so collaborative notes work offline.
//
// Load: online → the server's doc (remembered), plus this phone's unsynced
// doc state (merged in as the editor loads). Can't reach the server → the
// remembered doc, if there is one (edits go into the doc and merge on
// reconnect, so no conflicted copy); none → "unavailable" (the editor
// retries; an owner keeps editing unbound, a recipient is locked, as on the
// web). Refused (403: access removed) → unavailable, never "no doc yet":
// that would seed a second copy of the body.
//
// Save: kept on the phone first (pending), then sent; the merged answer goes
// back to the editor. Unsent states go up from flushPending on reconnect.

import type { CollabTarget as ApiTarget } from "@justnoted/api-client";
import {
  landed,
  pendingNotes,
  pendingStates,
  recordLocalState,
  rememberServerState,
  serverState,
  type CollabTarget,
  type MetaStore,
} from "./collab-store";

type Res<T> = ({ ok: true; status: number } & T) | { ok: false; status: number; error: string };

export interface CollabApi {
  load(target: ApiTarget): Promise<Res<{ state: string | null }>>;
  save(target: ApiTarget, state: string): Promise<Res<{ state?: string }>>;
}

export type LoadAnswer = { ok: true; state: string | null; localStates: string[] } | { ok: false };

/** No answer from the server (offline, timeout, server error, no /api/v1 yet): not a refusal. */
function unreachable(r: { ok: boolean; status: number }): boolean {
  return !r.ok && (r.status === 0 || r.status === 408 || r.status === 429 || r.status >= 500);
}

export class CollabHost {
  constructor(
    private readonly store: MetaStore,
    private readonly api: CollabApi,
  ) {}

  async load(noteId: string, target: CollabTarget): Promise<LoadAnswer> {
    const local = pendingStates(this.store, noteId);
    const r = await this.api.load(target).catch(() => ({ ok: false as const, status: 0, error: "network" }));
    if (r.ok) {
      if (r.state) rememberServerState(this.store, noteId, r.state);
      return { ok: true, state: r.state ?? null, localStates: local };
    }
    if (!unreachable(r)) return { ok: false };
    const cached = serverState(this.store, noteId);
    // Offline with a doc from before (or one this phone made): edit into it.
    if (cached || local.length) return { ok: true, state: cached, localStates: local };
    return { ok: false };
  }

  async save(noteId: string, target: CollabTarget, state: string): Promise<string | null> {
    recordLocalState(this.store, noteId, target, state);
    const r = await this.api.save(target, state).catch(() => ({ ok: false as const, status: 0, error: "network" }));
    if (!r.ok) return null;
    const merged = r.state ?? null;
    landed(this.store, noteId, state, merged);
    return merged;
  }

  /** Send every doc state still waiting (back online, app in the foreground). */
  async flushPending(): Promise<number> {
    let sent = 0;
    for (const { noteId, target } of pendingNotes(this.store)) {
      const [state] = pendingStates(this.store, noteId);
      if (!state) continue;
      const r = await this.api.save(target, state).catch(() => ({ ok: false as const, status: 0, error: "network" }));
      if (r.ok) {
        landed(this.store, noteId, state, r.state ?? null);
        sent++;
      } else if (unreachable(r)) break;
      else {
        // Refused (access gone, note trashed): nothing more to send for it.
        landed(this.store, noteId, state, null);
      }
    }
    return sent;
  }
}
