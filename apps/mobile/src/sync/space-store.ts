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

import type { CombinedNote, NoteSource, Notebook, Tag } from "@justnoted/core";
import { conflictStamp, type ConflictCopySpec } from "@justnoted/core/background-conflict";
import {
  QUEUE_PROBLEM_RETRIES,
  collapseQueued,
  queueBackoffMs,
  queueStatus,
  type CollapseDecision,
  type QueueOpView,
  type SyncStatus,
} from "@justnoted/core/outbox-rules";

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
  /** Move to a notebook (null: loose). */
  notebookId?: string | null;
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

/** Backoff after the Nth failed attempt: the web's queue backoff (packages/core outbox-rules). */
export const backoffMs = queueBackoffMs;

/** After this many failed attempts a note shows "Sync problem" (it keeps retrying). Same as the web. */
export const SYNC_PROBLEM_AFTER = QUEUE_PROBLEM_RETRIES;

/** How the shared queue rules see one of this outbox's ops. */
function opView(op: OutboxOp): QueueOpView<number> {
  switch (op.kind) {
    case "save":
      return { id: op.seq, kind: "content", baseVersion: op.baseVersion };
    case "fields":
      // One field per op (older builds queued several in one: those never
      // match a single field, so a newer change is queued after them).
      return { id: op.seq, kind: "field", field: Object.keys(op.payload).sort().join(",") };
    default:
      return { id: op.seq, kind: op.kind };
  }
}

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

  private opsFor(noteId: string): OutboxOp[] {
    return this.db
      .getAllSync<OutboxRow>("SELECT * FROM outbox WHERE note_id = ? ORDER BY seq", noteId)
      .map((r) => this.toOp(r));
  }

  /** Apply the shared collapse rules for a new op on `noteId`; returns the decision (removals done). */
  private collapse(noteId: string, incoming: Omit<QueueOpView<unknown>, "id">): CollapseDecision<number> & { ops: OutboxOp[] } {
    const ops = this.opsFor(noteId);
    const d = collapseQueued(ops.map(opView), incoming);
    for (const seq of d.remove) this.completeOp(seq);
    return { ...d, ops };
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

  /** This note's queued writes: how many, the most failed attempts, and the latest error. */
  noteOpsInfo(noteId: string): { count: number; attempts: number; lastError: string | null } {
    const rows = this.db.getAllSync<{ attempts: number; last_error: string | null }>(
      "SELECT attempts, last_error FROM outbox WHERE note_id = ? ORDER BY seq",
      noteId,
    );
    let attempts = 0;
    let lastError: string | null = null;
    for (const r of rows) {
      if (r.attempts >= attempts) {
        attempts = r.attempts;
        if (r.last_error) lastError = r.last_error;
      }
    }
    return { count: rows.length, attempts, lastError };
  }

  /** How many writes are queued in this space. */
  outboxCount(): number {
    return this.db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM outbox")?.n ?? 0;
  }

  /** The whole outbox as one state: synced, waiting, or "Sync problem". */
  status(): SyncStatus {
    return queueStatus(this.db.getAllSync<{ attempts: number }>("SELECT attempts FROM outbox").map((r) => r.attempts));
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
   * The editor's text, written synchronously (the write-ahead), then queued
   * under the shared collapse rules (packages/core outbox-rules): one save per
   * note, the latest text replacing the queued text in place. The queued save's
   * base version and conflicted-copy id stay those of its first edit: the
   * text was typed on top of that version, whatever server version the cache
   * has learned of since. A note still waiting for its create gets the text in
   * the create.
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
      const queuedSave = this.opFor(noteId, "save");
      const base = queuedSave?.baseVersion ?? note.version ?? 1;
      const d = this.collapse(noteId, { kind: "content", baseVersion: base });
      const payload = { content, goal: note.goal ?? 0, goalType: note.goal_type ?? "" };
      if (d.absorbInto !== null) {
        const create = d.ops.find((o) => o.seq === d.absorbInto)!;
        this.setPayload(create.seq, { ...create.payload, content, contentFormat: "markdown", updatedAt: now });
      } else if (d.replace !== null) {
        // In place: a save of the older text may be on its way right now, and
        // saveLanded must still find this op to rebase it.
        this.setPayload(d.replace, payload);
        this.db.runSync("UPDATE outbox SET next_at = 0 WHERE seq = ?", d.replace);
      } else {
        this.insertOp(noteId, "save", payload, now, base, { id: this.uuid(), stamp: conflictStamp(new Date(now)) });
      }
    });
    return ok;
  }

  /**
   * Title, pin, privacy, collapsed, order: applied here at once, then queued
   * one field per op under the shared rules (a newer value of a field replaces
   * the queued one; a note still waiting for its create takes the title in
   * the create).
   */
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
      if (patch.notebookId !== undefined) next.notebookId = patch.notebookId;
      next.updatedAt = now;
      this.putNote(next, note.localEdit ?? null);
      if (this.localOnly) return;
      for (const [key, value] of Object.entries(patch) as [keyof FieldsPatch, unknown][]) {
        if (value === undefined) continue;
        const d = this.collapse(noteId, { kind: "field", field: key });
        if (d.absorbInto !== null) {
          const create = d.ops.find((o) => o.seq === d.absorbInto)!;
          this.setPayload(create.seq, { ...create.payload, [key]: value });
        } else if (d.replace !== null) {
          this.setPayload(d.replace, { [key]: value });
        } else {
          this.insertOp(noteId, "fields", { [key]: value }, now);
        }
      }
    });
  }

  /**
   * Delete (accounts: to Trash; local notes: for good). Hidden at once and
   * marked pending; nothing new is queued onto it. Everything queued before it
   * (its create, its latest text, its fields) stays and is sent first, so the
   * server's Trash holds the note as it was here and Restore brings that back
   * (the shared rule; audit 2026-12-16). The delete itself is always queued.
   */
  deleteNote(noteId: string, now: number): void {
    if (this.localOnly) {
      this.removeNoteRow(noteId);
      return;
    }
    this.db.withTransactionSync(() => {
      this.collapse(noteId, { kind: "delete" });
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
      const d = this.collapse(note.id, { kind: "restore" });
      this.putNote({ ...note, deletedAt: null }, null);
      if (d.replace === null) this.insertOp(note.id, "restore", {}, now);
    });
  }

  /** Accounts: delete a trashed note for good. */
  purgeNote(noteId: string, now: number): void {
    this.db.withTransactionSync(() => {
      const d = this.collapse(noteId, { kind: "purge" });
      this.removeNoteRow(noteId);
      if (d.replace === null) this.insertOp(noteId, "purge", {}, now);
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

  /**
   * A background save met a newer server version (the engine's "keep both"):
   * in one transaction, the note takes the server's copy, the queued text
   * becomes `copy` (queued as a create), and the save is done. The copy holds
   * the LATEST queued text, so typing that went in after the send started is
   * in it too. If the copy already exists (a retry), it isn't made twice.
   */
  resolveBackgroundConflict(seq: number, server: CombinedNote, copy: CombinedNote, now: number): void {
    this.db.withTransactionSync(() => {
      const r = this.db.getFirstSync<OutboxRow>("SELECT * FROM outbox WHERE seq = ?", seq);
      const latest = r ? this.toOp(r).payload.content : undefined;
      this.completeOp(seq);
      const stillQueued = this.opsFor(server.id).length > 0;
      const local = this.getNote(server.id);
      this.putNote({ ...server, source: this.source }, stillQueued ? local?.localEdit ?? null : null);
      if (!this.getNote(copy.id)) {
        const made: CombinedNote = { ...copy, content: typeof latest === "string" ? latest : copy.content, source: this.source };
        this.putNote({ ...made, version: 1 }, now);
        this.insertOp(made.id, "create", made, now);
      }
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
      const queued = new Set(
        this.db.getAllSync<{ note_id: string }>("SELECT DISTINCT note_id FROM outbox WHERE kind != 'delete'").map((r) => r.note_id),
      );
      for (const id of ids) {
        // Its create or latest text is still queued ahead of the delete: the
        // server's list can't have settled it yet, and this row may be the
        // only copy shown until those land.
        if (queued.has(id)) continue;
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
  /**
   * Field changes (and creates) the server has confirmed, with when: a server
   * list READ BEFORE one landed doesn't have it yet, and must not undo it
   * (pin, then the launch-time fetch, started earlier, puts "unpinned" back).
   * In memory: only reads already on their way matter.
   */
  private landed = new Map<string, { fields: FieldsPatch; at: number; created: boolean }>();

  /** A queued field change (or a create) reached the server at `at`. */
  recordLanded(noteId: string, fields: FieldsPatch, at: number, created = false): void {
    const prev = this.landed.get(noteId);
    this.landed.set(noteId, { fields: { ...prev?.fields, ...fields }, at, created: created || !!prev?.created });
  }

  /**
   * Store the server list. `readAt`: when the read started (the engine
   * passes it); changes that landed after that are laid over the list, and
   * notes created after it are kept, as for anything still queued.
   */
  replaceNotes(list: CombinedNote[], readAt?: number): void {
    const fresh = new Map<string, { fields: FieldsPatch; created: boolean }>();
    if (readAt !== undefined) {
      for (const [id, l] of this.landed) {
        if (l.at >= readAt) fresh.set(id, l);
        else this.landed.delete(id); // this list has it
      }
    }
    this.db.withTransactionSync(() => {
      const unsynced = this.unsyncedIds();
      const keep = new Set(list.map((n) => n.id));
      // Renames, pins … still queued: the server's copy doesn't have them yet,
      // so lay them over it rather than show the old values until they land.
      const pendingFields = new Map<string, FieldsPatch>();
      for (const [id, l] of fresh) pendingFields.set(id, { ...l.fields });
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
          ...(p.notebookId !== undefined ? { notebookId: p.notebookId } : {}),
        };
      };
      for (const raw of list) {
        let n = withFields(raw);
        // A list read before our latest save landed: this device already has
        // a newer server version of the note. Keep it (the next list brings
        // the server up to it). Taking the older copy put an older text back
        // (a task unticked again), and the next edit's stale base then made a
        // "(conflicted copy)" of our own text.
        const cached = this.getNote(n.id);
        if (cached && !cached.deletedAt && (cached.version ?? 1) > (n.version ?? 1)) continue;
        // Never let a server row at the same version blank a body we hold:
        // an emptied body always comes with a newer version.
        if (cached && !cached.deletedAt && (cached.version ?? 1) === (n.version ?? 1) && !(n.content ?? "").trim() && (cached.content ?? "").trim()) {
          n = { ...n, content: cached.content, contentFormat: cached.contentFormat };
        }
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
        if (fresh.get(n.id)?.created) continue; // created after this list was read
        this.removeNoteRow(n.id);
      }
    });
  }

  /**
   * One server row from Realtime. Realtime rows are NOT whole rows: an
   * UPDATE leaves out unchanged large ("TOASTed") columns unless the table
   * has REPLICA IDENTITY FULL, so a long note's body is simply missing when
   * only its pin, title or notebook changed (`partial`). And a field-only
   * change doesn't bump the version, so its echo can arrive after a newer
   * local change of that field. The rules:
   *   - newer version with the body: replaces the note (its text kept while
   *     this phone has unsynced text for it)                  → "replaced"
   *   - newer version without the body: nothing here; fetch the full row
   *                                                          → "refetch"
   *   - same version: only the note's own fields (pin, title, privacy,
   *     collapsed, order, notebook), and none that this phone still has
   *     queued; never the body or the version                 → "merged"
   *   - older, or nothing changed                             → "ignored"
   * The body is only ever replaced by a newer version that carries it.
   */
  applyServerNote(n: CombinedNote, opts: { partial?: boolean } = {}): "replaced" | "merged" | "ignored" | "refetch" {
    let result: "replaced" | "merged" | "ignored" | "refetch" = "ignored";
    this.db.withTransactionSync(() => {
      if (this.isPendingDelete(n.id)) return;
      const local = this.getNote(n.id);
      if (!local) {
        if (opts.partial) result = "refetch";
        else {
          this.putNote(n, null);
          result = "replaced";
        }
        return;
      }
      const lv = local.version ?? 1;
      const sv = n.version ?? 1;
      if (sv < lv) return;
      if (sv > lv) {
        if (opts.partial) {
          result = "refetch";
          return;
        }
        if (local.localEdit && this.unsyncedIds().has(n.id)) {
          this.putNote({ ...n, content: local.content, contentFormat: local.contentFormat }, local.localEdit);
          return;
        }
        this.putNote(n, null);
        result = "replaced";
        return;
      }
      // Same version: the note's own fields only, never the body.
      const pending = this.pendingFieldKeys(n.id);
      const next: CombinedNote = { ...local };
      let changed = false;
      const take = <K extends keyof CombinedNote>(key: K, field: keyof FieldsPatch) => {
        if (pending.has(field) || n[key] === undefined || n[key] === local[key]) return;
        (next as unknown as Record<string, unknown>)[key as string] = n[key];
        changed = true;
      };
      take("isPinned", "isPinned");
      take("title", "title");
      take("isPrivate", "isPrivate");
      take("isCollapsed", "isCollapsed");
      take("order", "order");
      take("notebookId", "notebookId");
      if (!changed) return;
      this.putNote(next, local.localEdit ?? null);
      result = "merged";
    });
    return result;
  }

  /** The fields this note still has queued (a create counts as all of them). */
  private pendingFieldKeys(noteId: string): Set<keyof FieldsPatch> {
    const out = new Set<keyof FieldsPatch>();
    for (const op of this.opsFor(noteId)) {
      if (op.kind === "create") return new Set(["title", "isPinned", "isPrivate", "isCollapsed", "order", "notebookId"]);
      if (op.kind === "fields") for (const k of Object.keys(op.payload)) out.add(k as keyof FieldsPatch);
    }
    return out;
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

  /**
   * Empty this space: a signed-out account's parked notes, discarded by the
   * user's explicit choice (Settings). Never called by any automatic path.
   */
  discardAll(): void {
    this.db.withTransactionSync(() => {
      for (const t of ["outbox", "pending_deletes", "notes", "notebooks", "meta"]) this.db.runSync(`DELETE FROM ${t}`);
    });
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

  /** The account's tags and which notes carry them (cached server lists). */
  tags(): { tags: Tag[]; noteTags: Record<string, string[]>; sharedTagIds: string[] } {
    try {
      const raw = this.getMeta("tags");
      if (raw) {
        const v = JSON.parse(raw) as { tags?: Tag[]; noteTags?: Record<string, string[]>; sharedTagIds?: string[] };
        return { tags: v.tags ?? [], noteTags: v.noteTags ?? {}, sharedTagIds: v.sharedTagIds ?? [] };
      }
    } catch {}
    return { tags: [], noteTags: {}, sharedTagIds: [] };
  }

  replaceTags(tags: Tag[], noteTags: Record<string, string[]>, sharedTagIds?: string[]): void {
    const keep = sharedTagIds ?? this.tags().sharedTagIds;
    this.setMeta("tags", JSON.stringify({ tags, noteTags, sharedTagIds: keep }));
  }

  getMeta(key: string): string | null {
    return this.db.getFirstSync<{ value: string | null }>("SELECT value FROM meta WHERE key = ?", key)?.value ?? null;
  }

  setMeta(key: string, value: string | null): void {
    this.db.runSync("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", key, value);
  }
}
