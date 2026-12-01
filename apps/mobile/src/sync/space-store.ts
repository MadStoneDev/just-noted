// One "space"'s local database: the guest's notes (guest.db) or one account's
// (acct-<user id>.db). PLAN.md §3, "Storage layout".
//
// Every editor change is written here synchronously, before any network call
// (writeEdit), so the text is on disk within the editor's ~200 ms debounce of
// the keystroke. The network save runs later from the outbox. A queued op can't
// be sent under the wrong account because each account has its own file and
// its own outbox: the B7 guard made structural.
//
// Tables:
//   notes            the cached notes (CombinedNote JSON), with version and the
//                    local_edit mark (text typed here, not confirmed by a save)
//   outbox           writes waiting for the server, in order
//   pending_deletes  deletes the server hasn't confirmed (no ghost notes)
//   notebooks        cached notebooks (the All Notes view hides hidden ones)
//   meta             small key/values (e.g. the guest revision last seen)
//
// Pure TypeScript over a tiny synchronous SQL interface, so the tests run it
// against node:sqlite and the app against expo-sqlite.

import type { CombinedNote, NoteSource, Notebook } from "@justnoted/core";
import { conflictStamp, type ConflictCopySpec } from "@justnoted/core/background-conflict";

export interface SqlDb {
  execSync(sql: string): void;
  runSync(sql: string, ...params: SqlParam[]): unknown;
  getAllSync<T>(sql: string, ...params: SqlParam[]): T[];
  getFirstSync<T>(sql: string, ...params: SqlParam[]): T | null;
  withTransactionSync(fn: () => void): void;
}
export type SqlParam = string | number | null;

export type OutboxKind = "create" | "save" | "fields" | "delete" | "restore" | "purge";

export interface FieldsPatch {
  title?: string;
  isPinned?: boolean;
  isPrivate?: boolean;
  isCollapsed?: boolean;
  order?: number;
}

export interface OutboxOp {
  seq: number;
  noteId: string;
  kind: OutboxKind;
  /** create: the note; save: {content, goal, goalType}; fields: FieldsPatch. */
  payload: Record<string, unknown>;
  /** save: the version the text was edited from. */
  baseVersion: number | null;
  /** save: the conflicted copy this write makes, at most once (fixed at enqueue). */
  copy: ConflictCopySpec | null;
  queuedAt: number;
  attempts: number;
  nextAt: number;
  lastError: string | null;
}

interface OutboxRow {
  seq: number;
  note_id: string;
  kind: OutboxKind;
  payload: string;
  base_version: number | null;
  copy_id: string | null;
  copy_stamp: string | null;
  queued_at: number;
  attempts: number;
  next_at: number;
  last_error: string | null;
}

interface NoteRow {
  id: string;
  data: string;
  version: number;
  local_edit: number | null;
}

const SCHEMA_VERSION = 1;

/** Backoff after the Nth failed attempt: 2 s, 4 s, 8 s … capped at 5 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(2000 * 2 ** Math.max(0, attempts - 1), 5 * 60_000);
}

/** After this many failed attempts a note shows "Sync problem" (it keeps retrying). */
export const SYNC_PROBLEM_AFTER = 5;

export class SpaceStore {
  constructor(
    private readonly db: SqlDb,
    readonly source: NoteSource,
    /** The account id for a cloud space; null for the local space. */
    readonly account: string | null,
    private readonly uuid: () => string,
    /**
     * Local notes (PLAN.md §4, standalone): stored on this device only. Writes
     * go to SQLite and nowhere else: no outbox, no pending deletes, and a
     * delete removes the note (local notes have no Trash).
     */
    readonly localOnly = false,
  ) {
    this.migrate();
    if (localOnly) {
      // Builds before the standalone change queued local notes for Valkey.
      // Nothing is sent any more: drop that queue, and finish its deletes here.
      this.db.withTransactionSync(() => {
        this.db.runSync("DELETE FROM notes WHERE id IN (SELECT id FROM pending_deletes)");
        this.db.runSync("DELETE FROM pending_deletes");
        this.db.runSync("DELETE FROM outbox");
        this.db.runSync("UPDATE notes SET local_edit = NULL");
      });
    }
  }

  private migrate(): void {
    const row = this.db.getFirstSync<{ user_version: number }>("PRAGMA user_version");
    if ((row?.user_version ?? 0) >= SCHEMA_VERSION) return;
    this.db.execSync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY NOT NULL,
        data TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        local_edit INTEGER
      );
      CREATE TABLE IF NOT EXISTS outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        base_version INTEGER,
        copy_id TEXT,
        copy_stamp TEXT,
        queued_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_at INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS outbox_note ON outbox(note_id);
      CREATE TABLE IF NOT EXISTS pending_deletes (id TEXT PRIMARY KEY NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS notebooks (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT);
      PRAGMA user_version = ${SCHEMA_VERSION};
    `);
  }

  // ── notes ────────────────────────────────────────────────────────────────

  private toNote(r: NoteRow): CombinedNote {
    const n = JSON.parse(r.data) as CombinedNote;
    return { ...n, version: r.version, localEdit: r.local_edit ?? undefined, source: this.source };
  }

  allNotes(): CombinedNote[] {
    return this.db.getAllSync<NoteRow>("SELECT id, data, version, local_edit FROM notes").map((r) => this.toNote(r));
  }

  getNote(id: string): CombinedNote | null {
    const r = this.db.getFirstSync<NoteRow>("SELECT id, data, version, local_edit FROM notes WHERE id = ?", id);
    return r ? this.toNote(r) : null;
  }

  private putNote(n: CombinedNote, localEdit: number | null): void {
    const { localEdit: _l, version, ...rest } = n;
    this.db.runSync(
      "INSERT INTO notes (id, data, version, local_edit) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(id) DO UPDATE SET data = excluded.data, version = excluded.version, local_edit = excluded.local_edit",
      n.id,
      JSON.stringify({ ...rest, source: this.source }),
      version ?? 1,
      localEdit,
    );
  }

  private removeNoteRow(id: string): void {
    this.db.runSync("DELETE FROM notes WHERE id = ?", id);
  }

  // ── outbox ───────────────────────────────────────────────────────────────

  private toOp(r: OutboxRow): OutboxOp {
    return {
      seq: r.seq,
      noteId: r.note_id,
      kind: r.kind,
      payload: JSON.parse(r.payload) as Record<string, unknown>,
      baseVersion: r.base_version,
      copy: r.copy_id && r.copy_stamp ? { id: r.copy_id, stamp: r.copy_stamp } : null,
      queuedAt: r.queued_at,
      attempts: r.attempts,
      nextAt: r.next_at,
      lastError: r.last_error,
    };
  }

  outbox(): OutboxOp[] {
    return this.db.getAllSync<OutboxRow>("SELECT * FROM outbox ORDER BY seq").map((r) => this.toOp(r));
  }

  /** Ops due now, in order. An op waits while an earlier op for the same note is still queued. */
  dueOps(now: number): OutboxOp[] {
    const all = this.outbox();
    const blocked = new Set<string>();
    const due: OutboxOp[] = [];
    for (const op of all) {
      if (blocked.has(op.noteId)) continue;
      blocked.add(op.noteId);
      if (op.nextAt <= now) due.push(op);
    }
    return due;
  }

  private opFor(noteId: string, kind: OutboxKind): OutboxOp | null {
    const r = this.db.getFirstSync<OutboxRow>(
      "SELECT * FROM outbox WHERE note_id = ? AND kind = ? ORDER BY seq DESC LIMIT 1",
      noteId,
      kind,
    );
    return r ? this.toOp(r) : null;
  }

  private insertOp(noteId: string, kind: OutboxKind, payload: object, now: number, baseVersion: number | null = null, copy: ConflictCopySpec | null = null): void {
    this.db.runSync(
      "INSERT INTO outbox (note_id, kind, payload, base_version, copy_id, copy_stamp, queued_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      noteId,
      kind,
      JSON.stringify(payload),
      baseVersion,
      copy?.id ?? null,
      copy?.stamp ?? null,
      now,
    );
  }

  private setPayload(seq: number, payload: object): void {
    this.db.runSync("UPDATE outbox SET payload = ? WHERE seq = ?", JSON.stringify(payload), seq);
  }

  /** The op landed (or was refused for good): forget it. */
  completeOp(seq: number): void {
    this.db.runSync("DELETE FROM outbox WHERE seq = ?", seq);
  }

  /** The op failed in a way worth retrying: back off. */
  retryOpLater(seq: number, error: string, now: number): void {
    const r = this.db.getFirstSync<{ attempts: number }>("SELECT attempts FROM outbox WHERE seq = ?", seq);
    if (!r) return;
    const attempts = r.attempts + 1;
    this.db.runSync(
      "UPDATE outbox SET attempts = ?, next_at = ?, last_error = ? WHERE seq = ?",
      attempts,
      now + backoffMs(attempts),
      error.slice(0, 300),
      seq,
    );
  }

  /**
   * Try the op again after `delayMs` without counting a failed attempt: the
   * server isn't ready (no /api/v1 yet), which is nobody's problem.
   */
  deferOp(seq: number, now: number, delayMs: number, reason: string): void {
    this.db.runSync("UPDATE outbox SET next_at = ?, last_error = ? WHERE seq = ?", now + delayMs, reason, seq);
  }

  /** Make every queued op due now (back online, back in the foreground). */
  wakeOutbox(): void {
    this.db.runSync("UPDATE outbox SET next_at = 0");
  }

  /** Notes with an op that has failed SYNC_PROBLEM_AFTER times or more. */
  syncProblems(): Set<string> {
    return new Set(
      this.db
        .getAllSync<{ note_id: string }>("SELECT DISTINCT note_id FROM outbox WHERE attempts >= ?", SYNC_PROBLEM_AFTER)
        .map((r) => r.note_id),
    );
  }

  /** Notes with anything queued (shown as "Not synced yet"). */
  unsyncedIds(): Set<string> {
    return new Set(this.db.getAllSync<{ note_id: string }>("SELECT DISTINCT note_id FROM outbox").map((r) => r.note_id));
  }

  // ── local writes (each one write-ahead, then queued) ─────────────────────

  /** A new note, created here. Shown at once; sent by the outbox. */
  createNote(note: CombinedNote, now: number): void {
    if (this.localOnly) {
      this.putNote({ ...note, source: this.source, version: 1 }, null);
      return;
    }
    this.db.withTransactionSync(() => {
      this.putNote({ ...note, source: this.source, version: 1 }, now);
      this.insertOp(note.id, "create", { ...note, source: this.source }, now);
    });
  }

  /**
   * The editor's text, written synchronously (the write-ahead), then queued as
   * one collapsed save per note: the latest text replaces the queued text, the
   * base version and the conflicted-copy id stay those of the first queued edit.
   */
  writeEdit(noteId: string, content: string, now: number): boolean {
    let ok = false;
    this.db.withTransactionSync(() => {
      const note = this.getNote(noteId);
      if (!note || this.isPendingDelete(noteId)) return;
      ok = true;
      if (this.localOnly) {
        this.putNote({ ...note, content, contentFormat: "markdown", updatedAt: now }, null);
        return;
      }
      this.putNote({ ...note, content, contentFormat: "markdown", updatedAt: now }, now);
      const create = this.opFor(noteId, "create");
      if (create) {
        this.setPayload(create.seq, { ...create.payload, content, contentFormat: "markdown", updatedAt: now });
        return;
      }
      const save = this.opFor(noteId, "save");
      const payload = { content, goal: note.goal ?? 0, goalType: note.goal_type ?? "" };
      if (save) {
        this.setPayload(save.seq, payload);
        this.db.runSync("UPDATE outbox SET next_at = 0 WHERE seq = ?", save.seq);
      } else {
        this.insertOp(noteId, "save", payload, now, note.version ?? 1, { id: this.uuid(), stamp: conflictStamp(new Date(now)) });
      }
    });
    return ok;
  }

  /** Title, pin, privacy, collapsed, order: applied here, queued as one merged patch per note. */
  setFields(noteId: string, patch: FieldsPatch, now: number): void {
    this.db.withTransactionSync(() => {
      const note = this.getNote(noteId);
      if (!note || this.isPendingDelete(noteId)) return;
      const next: CombinedNote = { ...note };
      if (patch.title !== undefined) next.title = patch.title;
      if (patch.isPinned !== undefined) next.isPinned = patch.isPinned;
      if (patch.isPrivate !== undefined) next.isPrivate = patch.isPrivate;
      if (patch.isCollapsed !== undefined) next.isCollapsed = patch.isCollapsed;
      if (patch.order !== undefined) next.order = patch.order;
      next.updatedAt = now;
      this.putNote(next, note.localEdit ?? null);
      if (this.localOnly) return;
      const create = this.opFor(noteId, "create");
      if (create) {
        const p = create.payload as Partial<CombinedNote>;
        this.setPayload(create.seq, { ...p, ...patch });
        return;
      }
      const fields = this.opFor(noteId, "fields");
      // Merge into the queued patch only if nothing else for this note was queued after it.
      const last = this.db.getFirstSync<{ seq: number }>("SELECT MAX(seq) AS seq FROM outbox WHERE note_id = ?", noteId);
      if (fields && last?.seq === fields.seq) this.setPayload(fields.seq, { ...fields.payload, ...patch });
      else this.insertOp(noteId, "fields", patch, now);
    });
  }

  /**
   * Delete (accounts: to Trash; guests: for good). Hidden at once and marked
   * pending; nothing more is sent for the note. A note that never reached the
   * server is just dropped here.
   */
  deleteNote(noteId: string, now: number): void {
    if (this.localOnly) {
      this.removeNoteRow(noteId);
      return;
    }
    this.db.withTransactionSync(() => {
      const neverSent = !!this.opFor(noteId, "create");
      this.db.runSync("DELETE FROM outbox WHERE note_id = ? AND kind IN ('create', 'save', 'fields')", noteId);
      if (neverSent) {
        this.removeNoteRow(noteId);
        return;
      }
      const note = this.getNote(noteId);
      if (note) this.putNote({ ...note, deletedAt: now }, note.localEdit ?? null);
      this.db.runSync("INSERT OR REPLACE INTO pending_deletes (id, at) VALUES (?, ?)", noteId, now);
      this.insertOp(noteId, "delete", {}, now);
    });
  }

  /** Accounts: bring a note back from Trash. */
  restoreNote(note: CombinedNote, now: number): void {
    this.db.withTransactionSync(() => {
      this.db.runSync("DELETE FROM pending_deletes WHERE id = ?", note.id);
      this.db.runSync("DELETE FROM outbox WHERE note_id = ? AND kind = 'delete'", note.id);
      this.putNote({ ...note, deletedAt: null }, null);
      this.insertOp(note.id, "restore", {}, now);
    });
  }

  /** Accounts: delete a trashed note for good. */
  purgeNote(noteId: string, now: number): void {
    this.db.withTransactionSync(() => {
      this.db.runSync("DELETE FROM outbox WHERE note_id = ? AND kind IN ('save', 'fields', 'restore')", noteId);
      this.removeNoteRow(noteId);
      this.insertOp(noteId, "purge", {}, now);
    });
  }

  // ── results from the server ──────────────────────────────────────────────

  /**
   * A save landed at `version`, carrying `sentContent`. The queued save goes
   * if it still holds that text; if the user typed more meanwhile, it stays,
   * now based on `version`. The note's local_edit mark clears only when the
   * note still holds exactly what landed.
   */
  saveLanded(seq: number, sentContent: string, version: number | undefined): void {
    this.db.withTransactionSync(() => {
      const r = this.db.getFirstSync<OutboxRow>("SELECT * FROM outbox WHERE seq = ?", seq);
      if (!r) return;
      const op = this.toOp(r);
      const stillSame = op.payload.content === sentContent;
      if (stillSame) this.completeOp(seq);
      else if (typeof version === "number") this.db.runSync("UPDATE outbox SET base_version = ?, attempts = 0, next_at = 0 WHERE seq = ?", version, seq);
      const note = this.getNote(op.noteId);
      if (!note) return;
      const v = typeof version === "number" ? version : note.version ?? 1;
      const clean = note.content === sentContent;
      this.putNote({ ...note, version: v }, clean ? null : note.localEdit ?? Date.now());
    });
  }

  /** The note now has server version `version` (a fields write, a create). */
  setVersion(noteId: string, version: number): void {
    this.db.runSync("UPDATE notes SET version = ? WHERE id = ?", version, noteId);
  }

  /** A create landed: the note exists on the server now. */
  createLanded(seq: number, noteId: string, sentContent: string): void {
    this.db.withTransactionSync(() => {
      this.completeOp(seq);
      const note = this.getNote(noteId);
      if (note && note.content === sentContent && !this.opFor(noteId, "save")) this.putNote(note, null);
    });
  }

  /** Rebase a queued save onto a newer server version (after a foreground conflict was resolved). */
  rebaseSave(seq: number, version: number): void {
    this.db.runSync("UPDATE outbox SET base_version = ? WHERE seq = ?", version, seq);
  }

  // ── pending deletes ──────────────────────────────────────────────────────

  isPendingDelete(id: string): boolean {
    return !!this.db.getFirstSync("SELECT id FROM pending_deletes WHERE id = ?", id);
  }

  pendingDeletes(): { id: string; at: number }[] {
    return this.db.getAllSync<{ id: string; at: number }>("SELECT id, at FROM pending_deletes");
  }

  clearPendingDeletes(ids: string[]): void {
    if (ids.length === 0) return;
    this.db.withTransactionSync(() => {
      for (const id of ids) {
        this.db.runSync("DELETE FROM pending_deletes WHERE id = ?", id);
        // Gone from the server: gone here too (unless restored meanwhile).
        const n = this.getNote(id);
        if (n?.deletedAt) this.removeNoteRow(id);
      }
    });
  }

  // ── replacing the cache with a server list ───────────────────────────────

  /**
   * Store the list the engine decided to show (after reconcile). Rows with
   * queued writes keep their local text and mark; local-only notes still
   * waiting for their create are kept; anything else not in the list is gone
   * from the server and goes here too.
   */
  replaceNotes(list: CombinedNote[]): void {
    this.db.withTransactionSync(() => {
      const unsynced = this.unsyncedIds();
      const keep = new Set(list.map((n) => n.id));
      // Renames, pins … still queued: the server's copy doesn't have them yet,
      // so lay them over it rather than show the old values until they land.
      const pendingFields = new Map<string, FieldsPatch>();
      for (const op of this.outbox()) {
        if (op.kind === "fields") pendingFields.set(op.noteId, { ...pendingFields.get(op.noteId), ...(op.payload as FieldsPatch) });
      }
      const withFields = (n: CombinedNote): CombinedNote => {
        const p = pendingFields.get(n.id);
        if (!p) return n;
        return {
          ...n,
          ...(p.title !== undefined ? { title: p.title } : {}),
          ...(p.isPinned !== undefined ? { isPinned: p.isPinned } : {}),
          ...(p.isPrivate !== undefined ? { isPrivate: p.isPrivate } : {}),
          ...(p.isCollapsed !== undefined ? { isCollapsed: p.isCollapsed } : {}),
          ...(p.order !== undefined ? { order: p.order } : {}),
        };
      };
      for (const raw of list) {
        const n = withFields(raw);
        // A list read before our latest save landed: this device already has
        // a newer server version of the note. Keep it (the next list brings
        // the server up to it). Taking the older copy put an older text back
        // (a task unticked again), and the next edit's stale base then made a
        // "(conflicted copy)" of our own text.
        const cached = this.getNote(n.id);
        if (cached && !cached.deletedAt && (cached.version ?? 1) > (n.version ?? 1)) continue;
        if (unsynced.has(n.id)) {
          const local = this.getNote(n.id);
          if (local && local.localEdit) {
            // Keep the typed text; take the server's other fields and version.
            this.putNote({ ...n, content: local.content, contentFormat: local.contentFormat, deletedAt: local.deletedAt ?? n.deletedAt }, local.localEdit);
            continue;
          }
        }
        this.putNote(n, null);
      }
      for (const n of this.allNotes()) {
        if (keep.has(n.id) || unsynced.has(n.id) || this.isPendingDelete(n.id)) continue;
        this.removeNoteRow(n.id);
      }
    });
  }

  /** Overwrite one cached note with the server's copy (realtime), unless it has unsynced text. */
  applyServerNote(n: CombinedNote): boolean {
    let applied = false;
    this.db.withTransactionSync(() => {
      if (this.isPendingDelete(n.id)) return;
      const local = this.getNote(n.id);
      if (local && (local.version ?? 1) > (n.version ?? 1)) return;
      if (local?.localEdit && this.unsyncedIds().has(n.id)) {
        this.putNote({ ...n, content: local.content, contentFormat: local.contentFormat }, local.localEdit);
        return;
      }
      this.putNote(n, null);
      applied = true;
    });
    return applied;
  }

  /** Take the server's copy, local text or not (a background write kept the server's note). */
  adoptServerNote(n: CombinedNote): void {
    this.putNote(n, null);
  }

  /** Forget a note and anything queued for it (it's gone on the server; its text was salvaged). */
  dropNote(id: string): void {
    this.db.withTransactionSync(() => {
      this.db.runSync("DELETE FROM outbox WHERE note_id = ?", id);
      this.db.runSync("DELETE FROM pending_deletes WHERE id = ?", id);
      this.removeNoteRow(id);
    });
  }

  removeServerNote(id: string): void {
    if (this.unsyncedIds().has(id)) return;
    this.removeNoteRow(id);
  }

  // ── notebooks, meta ──────────────────────────────────────────────────────

  notebooks(): Notebook[] {
    return this.db.getAllSync<{ data: string }>("SELECT data FROM notebooks").map((r) => JSON.parse(r.data) as Notebook);
  }

  replaceNotebooks(list: Notebook[]): void {
    this.db.withTransactionSync(() => {
      this.db.runSync("DELETE FROM notebooks");
      for (const nb of list) this.db.runSync("INSERT INTO notebooks (id, data) VALUES (?, ?)", nb.id, JSON.stringify(nb));
    });
  }

  getMeta(key: string): string | null {
    return this.db.getFirstSync<{ value: string | null }>("SELECT value FROM meta WHERE key = ?", key)?.value ?? null;
  }

  setMeta(key: string, value: string | null): void {
    this.db.runSync("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", key, value);
  }
}
