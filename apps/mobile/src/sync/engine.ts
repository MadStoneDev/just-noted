// The sync engine for one space (the guest, or one signed-in account): it
// sends the outbox to the server and folds server lists back into the local
// store. PLAN.md §3 "Web guarantee → native equivalent".
//
// Conflict policy, as on the web (use-notes-operations saveNoteContent and the
// offline queue):
//   - Foreground (the note open in the editor, app active): CAS on the base
//     version. A stale base whose server text differs saves the SERVER's text
//     as a "(conflicted copy)" note, adopts the server version and retries, so
//     the user's typing stays in the note they're editing. Same text: adopt.
//     Deleted elsewhere: the typing is saved as a "(recovered)" note.
//     Guests: Valkey does the same atomically (the stale text becomes a copy).
//   - Background (anything else: a launch replay, a note closed before its
//     save went out): the server never overwrites past the base; the queued
//     text becomes the conflicted copy whose id was fixed at enqueue, so a
//     retry makes at most one.
// Reconcile (launch, foreground, reconnect, poll, realtime): the server list
// replaces the cache except where this device has unsynced text, notes still
// waiting for their create, and pending deletes (hidden until a server list
// confirms them, re-sent after the grace period).
//
// Framework-free; the React layer (notes-provider.tsx) drives it.

import {
  combiToRedis,
  redisToCombi,
  sameNoteContent,
  type CombinedNote,
  type Notebook,
  type RedisNote,
} from "@justnoted/core";
import { conflictCopyTitle, conflictStamp } from "@justnoted/core/background-conflict";
import { settlePendingDeletes, hidePendingDeletes, RESEND_GRACE_MS } from "@justnoted/core/pending-deletes";
import { API_UNAVAILABLE, isRetryable, type ApiClient, type ApiResult } from "@justnoted/api-client";
import { SpaceStore, type OutboxOp, type FieldsPatch } from "./space-store";

/**
 * "local": notes stored on this device only (no server at all; PLAN.md §4).
 * "account": a signed-in account, synced through /api/v1.
 * "guest": guest notes synced to Valkey (the web's model); not used by the
 * app since the standalone change, kept for the optional recovery-key sync.
 */
export type SpaceKind = "local" | "account" | "guest";

/** How long to wait before asking again when the server has no /api/v1 yet. */
export const SERVER_NOT_READY_RETRY_MS = 5 * 60_000;

export interface ServerList {
  notes: CombinedNote[];
  notebooks?: Notebook[];
}

export interface EngineDeps {
  kind: SpaceKind;
  store: SpaceStore;
  api: ApiClient;
  /** Fetch the live server list (accounts read Supabase directly under RLS). Null on failure. */
  fetchList: () => Promise<ServerList | null>;
  uuid: () => string;
  now?: () => number;
  /** Debounce between an edit and its network save. */
  saveDelayMs?: number;
  /** Refresh the access token after a 401 (accounts). */
  refreshAuth?: () => Promise<boolean>;
  log?: (msg: string) => void;
}

export interface EngineEvents {
  /** The note list (or a note's sync state) changed. */
  changed: () => void;
  /** The server changed a note the editor may be showing (realtime, refresh). */
  remoteNote: (note: CombinedNote) => void;
  /** The open note was replaced: deleted elsewhere and salvaged as `toId`. */
  moved: (fromId: string, toId: string) => void;
}

export type SyncState = "synced" | "pending" | "problem";

/** Continuous typing delays the network save by at most this long. */
export const SAVE_MAX_WAIT_MS = 5000;

export class SyncEngine {
  readonly kind: SpaceKind;
  readonly store: SpaceStore;
  private api: ApiClient;
  private deps: EngineDeps;
  private now: () => number;
  private listeners = new Set<Partial<EngineEvents>>();
  private draining = false;
  private drainAgain = false;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the pending debounced save was first scheduled (for the max wait). */
  private debounceSince: number | null = null;
  private refreshing: Promise<void> | null = null;
  private stopped = false;
  /** The note open in the editor while the app is in the foreground. */
  foregroundNoteId: string | null = null;
  /** Set while the network looks down: drains stop at the first failure. */
  offline = false;
  /** The server answered but has no /api/v1 (not deployed yet): writes wait, queued. */
  serverNotReady = false;
  lastRefreshOk = 0;

  constructor(deps: EngineDeps) {
    this.deps = deps;
    this.kind = deps.kind;
    this.store = deps.store;
    this.api = deps.api;
    this.now = deps.now ?? Date.now;
  }

  on(l: Partial<EngineEvents>): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit<K extends keyof EngineEvents>(k: K, ...args: Parameters<EngineEvents[K]>): void {
    for (const l of this.listeners) (l[k] as ((...a: unknown[]) => void) | undefined)?.(...args);
  }

  stop(): void {
    this.stopped = true;
    if (this.drainTimer) clearTimeout(this.drainTimer);
    this.listeners.clear();
  }

  // ── reading ──────────────────────────────────────────────────────────────

  /** The notes to show: the cache, with pending deletes hidden as tombstones. */
  notes(): CombinedNote[] {
    const pending = new Set(this.store.pendingDeletes().map((p) => p.id));
    return hidePendingDeletes(this.store.allNotes(), pending, this.now());
  }

  notebooks(): Notebook[] {
    return this.store.notebooks();
  }

  syncState(noteId: string): SyncState {
    if (this.store.syncProblems().has(noteId)) return "problem";
    return this.store.unsyncedIds().has(noteId) ? "pending" : "synced";
  }

  // ── local actions (write-ahead, then the outbox) ─────────────────────────

  create(note: CombinedNote): void {
    this.store.createNote(note, this.now());
    this.emit("changed");
    this.scheduleDrain(0);
  }

  /** An editor change. Synchronous write to SQLite; the network save follows after the debounce. */
  edit(noteId: string, markdown: string): boolean {
    const ok = this.store.writeEdit(noteId, markdown, this.now());
    if (ok) {
      this.emit("changed");
      // Debounced, but never held back longer than SAVE_MAX_WAIT_MS by
      // continuous typing (the text is already on disk either way).
      const now = this.now();
      if (this.debounceSince === null) this.debounceSince = now;
      const waited = now - this.debounceSince;
      if (this.drainTimer && waited >= SAVE_MAX_WAIT_MS) return ok;
      this.scheduleDrain(this.deps.saveDelayMs ?? 1000);
    }
    return ok;
  }

  setFields(noteId: string, patch: FieldsPatch): void {
    this.store.setFields(noteId, patch, this.now());
    this.emit("changed");
    this.scheduleDrain(0);
  }

  remove(noteId: string): void {
    this.store.deleteNote(noteId, this.now());
    this.emit("changed");
    this.scheduleDrain(0);
  }

  restore(note: CombinedNote): void {
    this.store.restoreNote({ ...note, source: this.store.source }, this.now());
    this.emit("changed");
    this.scheduleDrain(0);
  }

  purge(noteId: string): void {
    this.store.purgeNote(noteId, this.now());
    this.emit("changed");
    this.scheduleDrain(0);
  }

  /** Accounts: the Trash, from the server. */
  async trash(): Promise<CombinedNote[] | null> {
    // Accounts only: local notes are deleted outright.
    if (this.kind !== "account") return [];
    const r = await this.api.notes.listTrash();
    return r.ok ? r.notes : null;
  }

  // ── the outbox ───────────────────────────────────────────────────────────

  scheduleDrain(delayMs: number): void {
    if (this.stopped) return;
    if (this.drainTimer) clearTimeout(this.drainTimer);
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      this.debounceSince = null;
      void this.drain();
    }, delayMs);
  }

  /** Make every queued op due and send them (back online / foreground). */
  wake(): void {
    if (this.kind === "local") return;
    this.offline = false;
    this.store.wakeOutbox();
    this.scheduleDrain(0);
  }

  /** Send due ops, one at a time, in order. Resolves when the outbox has nothing due (or sending failed). */
  async drain(): Promise<void> {
    if (this.stopped || this.kind === "local") return;
    if (this.draining) {
      this.drainAgain = true;
      return;
    }
    this.draining = true;
    try {
      do {
        this.drainAgain = false;
        for (let guard = 0; guard < 200; guard++) {
          const [op] = this.store.dueOps(this.now());
          if (!op || this.stopped) break;
          const outcome = await this.send(op);
          this.emit("changed");
          if (outcome === "stop") break;
        }
      } while (this.drainAgain && !this.stopped);
    } finally {
      this.draining = false;
    }
    // Something backed off: try again when it's due.
    const next = this.store.outbox().reduce((m, o) => Math.min(m, o.nextAt), Infinity);
    if (Number.isFinite(next) && !this.stopped && !this.offline) {
      this.scheduleDrain(Math.max(250, next - this.now()));
    }
  }

  /** "next": carry on with the next op. "stop": stop this drain (offline, auth). */
  private async send(op: OutboxOp): Promise<"next" | "stop"> {
    try {
      switch (op.kind) {
        case "create":
          return await this.sendCreate(op);
        case "save":
          return await this.sendSave(op);
        case "fields":
          return this.finish(op, this.kind === "account" ? await this.api.notes.fields(op.noteId, op.payload) : await this.api.guest.fields(op.noteId, op.payload), { gone: "drop" });
        case "delete":
          return this.finish(op, this.kind === "account" ? await this.api.notes.trash(op.noteId) : await this.api.guest.remove(op.noteId), { gone: "drop" });
        case "restore": {
          const out = this.finish(op, await this.api.notes.restore(op.noteId), { gone: "drop" });
          void this.refresh();
          return out;
        }
        case "purge":
          return this.finish(op, await this.api.notes.purge(op.noteId), { gone: "drop" });
      }
    } catch (e) {
      this.store.retryOpLater(op.seq, e instanceof Error ? e.message : String(e), this.now());
      return "stop";
    }
  }

  /** Common result handling: success completes; retryable backs off and stops the drain. */
  private finish(op: OutboxOp, r: ApiResult<object>, opts: { gone: "drop" | "keep" }): "next" | "stop" {
    if (r.ok) {
      this.store.completeOp(op.seq);
      this.offline = false;
      this.serverNotReady = false;
      return "next";
    }
    if (!r.ok && r.error === API_UNAVAILABLE) {
      // Not a failure of this write: the server can't take any yet. Keep
      // everything queued, try again later; no "Sync problem".
      this.serverNotReady = true;
      this.store.deferOp(op.seq, this.now(), SERVER_NOT_READY_RETRY_MS, API_UNAVAILABLE);
      return "stop";
    }
    if (r.status === 404 && opts.gone === "drop") {
      this.store.completeOp(op.seq);
      return "next";
    }
    if (r.status === 401) {
      this.store.retryOpLater(op.seq, r.error, this.now());
      void this.deps.refreshAuth?.().then((ok) => ok && this.wake());
      return "stop";
    }
    this.store.retryOpLater(op.seq, r.error, this.now());
    if (r.status === 0) this.offline = true;
    // Not worth retrying soon (a 4xx): it stays queued and shows "Sync problem"
    // after a few attempts, but the rest of the outbox still goes.
    return isRetryable(r) ? "stop" : "next";
  }

  private async sendCreate(op: OutboxOp): Promise<"next" | "stop"> {
    const note = op.payload as unknown as CombinedNote;
    const content = typeof note.content === "string" ? note.content : "";
    const r =
      this.kind === "account"
        ? await this.api.notes.create({ ...note, source: "supabase" })
        : await this.api.guest.create(combiToRedis({ ...note, source: "redis" }));
    if (r.ok) {
      this.store.createLanded(op.seq, op.noteId, content);
      this.offline = false;
      this.serverNotReady = false;
      return "next";
    }
    return this.finish(op, r, { gone: "keep" });
  }

  private async sendSave(op: OutboxOp): Promise<"next" | "stop"> {
    const p = op.payload as { content: string; goal?: number; goalType?: string };
    const foreground = op.noteId === this.foregroundNoteId;
    const base = op.baseVersion ?? undefined;

    if (this.kind === "guest") {
      const r = await this.api.guest.save(op.noteId, {
        content: p.content,
        goal: p.goal,
        goalType: p.goalType,
        baseVersion: base,
        ...(foreground || !op.copy ? {} : { conflictCopy: op.copy }),
      });
      if (r.ok) {
        this.store.saveLanded(op.seq, p.content, r.version);
        this.offline = false;
        this.serverNotReady = false;
        // Valkey made a copy (of the old text, foreground; of ours, background).
        if (r.conflicted) void this.refresh();
        return "next";
      }
      if (r.status === 404) return this.salvage(op, p.content);
      return this.finish(op, r, { gone: "keep" });
    }

    if (!foreground) {
      const r = await this.api.notes.save(op.noteId, {
        content: p.content,
        goal: p.goal,
        goalType: p.goalType,
        baseVersion: base,
        ...(op.copy ? { conflictCopy: op.copy } : {}),
      });
      if (r.ok) {
        if (r.conflicted) {
          // The server kept its note; our text is the copy. Take the server's.
          this.store.completeOp(op.seq);
          void this.refresh();
        } else {
          this.store.saveLanded(op.seq, p.content, r.version);
        }
        this.offline = false;
        return "next";
      }
      if (r.status === 404) return this.salvage(op, p.content);
      return this.finish(op, r, { gone: "keep" });
    }

    // Foreground CAS, with one conflict resolution and retry.
    let baseVersion = base;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await this.api.notes.save(op.noteId, { content: p.content, goal: p.goal, goalType: p.goalType, baseVersion });
      if (r.ok) {
        this.store.saveLanded(op.seq, p.content, r.version);
        this.offline = false;
        this.serverNotReady = false;
        return "next";
      }
      if (r.status === 404) return this.salvage(op, p.content);
      if (r.status !== 409) return this.finish(op, r, { gone: "keep" });
      const current = (r.body?.current ?? null) as CombinedNote | null;
      if (!current) return this.salvage(op, p.content);
      if (current.deletedAt) return this.salvage(op, p.content, current);
      if (sameNoteContent(current.content, p.content)) {
        this.store.saveLanded(op.seq, p.content, current.version);
        return "next";
      }
      if (attempt === 0) {
        // Keep both: the server's text as a new copy, ours stays in the note.
        const stamp = conflictStamp(new Date(this.now()));
        this.store.createNote(
          {
            ...current,
            id: this.deps.uuid(),
            title: conflictCopyTitle(current.title, stamp),
            isPinned: false,
            version: 1,
            createdAt: this.now(),
            updatedAt: this.now(),
            deletedAt: null,
            source: this.store.source,
          },
          this.now(),
        );
        this.store.setVersion(op.noteId, current.version ?? 1);
        this.store.rebaseSave(op.seq, current.version ?? 1);
        baseVersion = current.version ?? 1;
      }
    }
    // Raced again: leave it queued; the next drain tries from the new base.
    this.store.retryOpLater(op.seq, "conflict", this.now());
    return "next";
  }

  /**
   * The note is gone on the server (deleted on another device) but this device
   * has text for it: never lose it. Saved as a new "(recovered)" note; the
   * original goes from the list.
   */
  private salvage(op: OutboxOp, content: string, current?: CombinedNote): "next" {
    const local = this.store.getNote(op.noteId);
    const id = this.deps.uuid();
    const base = local ?? current;
    this.store.completeOp(op.seq);
    if (base) {
      this.store.createNote(
        {
          ...base,
          id,
          title: `${base.title || "Untitled"} (recovered)`,
          content,
          contentFormat: "markdown",
          version: 1,
          createdAt: this.now(),
          updatedAt: this.now(),
          deletedAt: null,
          source: this.store.source,
        },
        this.now(),
      );
    }
    this.store.dropNote(op.noteId);
    this.emit("moved", op.noteId, id);
    this.scheduleDrain(0);
    return "next";
  }

  // ── server → local ───────────────────────────────────────────────────────

  /** Fetch the server list and fold it in. Concurrent calls share one fetch. */
  refresh(): Promise<void> {
    if (this.kind === "local") return Promise.resolve();
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        const list = await this.deps.fetchList();
        if (!list || this.stopped) return;
        this.applyList(list);
        this.lastRefreshOk = this.now();
        this.offline = false;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** Fold a fresh server list into the store (rules at the top of the file). */
  applyList(list: ServerList): void {
    const before = new Map(this.store.allNotes().map((n) => [n.id, n]));
    const pending = this.store.pendingDeletes().map((p) => ({
      id: p.id,
      source: this.store.source,
      account: this.store.account,
      at: p.at,
    }));
    const fetched = { redis: this.kind === "guest", supabase: this.kind === "account" };
    const { confirmed, resend } = settlePendingDeletes(
      pending,
      list.notes,
      fetched,
      this.store.account,
      this.now(),
      RESEND_GRACE_MS,
    );
    this.store.clearPendingDeletes(confirmed);
    if (resend.length) this.wake();

    this.store.replaceNotes(list.notes.map((n) => ({ ...n, source: this.store.source })));
    if (list.notebooks) this.store.replaceNotebooks(list.notebooks);

    // Tell the editor about server changes to a note it may be showing.
    for (const n of list.notes) {
      const old = before.get(n.id);
      if (old && (old.version ?? 1) < (n.version ?? 1)) {
        const now = this.store.getNote(n.id);
        if (now) this.emit("remoteNote", now);
      }
    }
    this.emit("changed");
    if (this.store.outbox().length) this.scheduleDrain(0);
  }

  /** One note from realtime. */
  applyRemote(n: CombinedNote | null, removedId?: string): void {
    if (!n && removedId) {
      this.store.removeServerNote(removedId);
      this.emit("changed");
      return;
    }
    if (!n) return;
    const note = { ...n, source: this.store.source };
    if (note.deletedAt) {
      if (!this.store.isPendingDelete(note.id)) this.store.removeServerNote(note.id);
      this.emit("changed");
      return;
    }
    if (this.store.applyServerNote(note)) this.emit("remoteNote", note);
    this.emit("changed");
  }
}

/** Guest notes from the API → CombinedNote. */
export function guestListToNotes(notes: RedisNote[]): CombinedNote[] {
  return notes.filter((n) => n && n.id).map((n) => redisToCombi(n));
}
