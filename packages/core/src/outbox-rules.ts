// The offline queue's rules, shared by the web (src/utils/offline-queue.ts,
// IndexedDB) and the app (apps/mobile/src/sync/space-store.ts, SQLite). Each
// caller owns its storage and its op shapes; it describes its queued ops to
// these functions as QueueOpView and applies what they decide.
//
//   - Collapse (collapseQueued): what a new op does to the ops already queued
//     for the same note. A delete never clears what is queued before it (the
//     create, the latest text: they replay first, so the Trash holds them);
//     only a purge drops queued edits; a queued create
//     absorbs a later content or title change; otherwise a newer op of the same
//     kind takes the place of the older one, except that a content edit only
//     replaces one made from the same server version (an older edit on a
//     different base stays, replays first, and becomes a conflicted copy rather
//     than vanishing).
//   - Order (QueuePassGate): ops replay oldest first; within one note an op
//     never overtakes an earlier op for the same note that is waiting or has
//     failed, but one stuck note never holds up the others.
//   - Backoff (queueBackoffMs): exponential, from QUEUE_BACKOFF_BASE_MS up to
//     QUEUE_BACKOFF_MAX_MS. An op is never dropped for failing; after
//     QUEUE_PROBLEM_RETRIES failed attempts its note shows "Sync problem" and
//     it keeps retrying.
//
// Pure: no storage, no timers, no network.

/** First retry waits this long; each later one doubles it. */
export const QUEUE_BACKOFF_BASE_MS = 5000;
/** Retries never wait longer than this. */
export const QUEUE_BACKOFF_MAX_MS = 5 * 60_000;
/** After this many failed attempts a note shows "Sync problem" (it keeps retrying). */
export const QUEUE_PROBLEM_RETRIES = 3;

/** How long to wait after the Nth failed attempt (0 before any failure). */
export function queueBackoffMs(retryCount: number): number {
  if (retryCount <= 0) return 0;
  return Math.min(QUEUE_BACKOFF_BASE_MS * 2 ** (retryCount - 1), QUEUE_BACKOFF_MAX_MS);
}

/** Time left before an op that failed `retryCount` times, last at `lastAttempt`, may be tried again. */
export function backoffWaitLeft(retryCount: number, lastAttempt: number | null | undefined, now: number): number {
  if (retryCount <= 0 || !lastAttempt) return 0;
  return Math.max(0, queueBackoffMs(retryCount) - (now - lastAttempt));
}

/** This op has failed often enough that its note shows "Sync problem". */
export function isSyncProblem(retryCount: number): boolean {
  return retryCount >= QUEUE_PROBLEM_RETRIES;
}

/**
 * What a queued op is, as far as the rules care.
 *   create   the note doesn't exist on the server yet
 *   content  the note's text (with the version it was edited from)
 *   field    one field: title, pin, privacy, collapsed, order …
 *   delete   to Trash (accounts) or gone (guests)
 *   restore  out of Trash
 *   purge    deleted for good from Trash
 */
export type QueueOpKind = "create" | "content" | "field" | "delete" | "restore" | "purge";

export interface QueueOpView<Id> {
  id: Id;
  kind: QueueOpKind;
  /** field ops: which field ("title", "isPinned" …). */
  field?: string;
  /** content ops: the server version the text was edited from (absent on entries from older builds). */
  baseVersion?: number | null;
}

/** Fields a queued create takes in directly (the create carries them). */
const CREATE_ABSORBS_FIELDS = new Set(["title"]);

export interface CollapseDecision<Id> {
  /** Queued ops the new one makes obsolete: delete them. */
  remove: Id[];
  /**
   * The queued op the new one takes the place of (same kind, same field, and
   * for content the same base), or null. The caller either rewrites that op
   * with the new payload where it stands, or removes it and adds the new op;
   * both are the same rule.
   */
  replace: Id | null;
  /** A queued create the new op folds into: write the change into the create's note, add nothing. */
  absorbInto: Id | null;
}

/**
 * A newer content edit replaces an older one only when both were made from
 * the same server version (or the older one predates versioned entries).
 */
export function contentReplaces(olderBase: number | null | undefined, newerBase: number | null | undefined): boolean {
  return olderBase === undefined || olderBase === null || olderBase === newerBase;
}

/**
 * What queuing `incoming` does to the ops already queued for its note
 * (`existing`, oldest first). If neither `replace` nor `absorbInto` is set the
 * new op is simply added.
 */
export function collapseQueued<Id>(
  existing: readonly QueueOpView<Id>[],
  incoming: Omit<QueueOpView<unknown>, "id">,
): CollapseDecision<Id> {
  const none: CollapseDecision<Id> = { remove: [], replace: null, absorbInto: null };

  // To Trash: everything queued before it is still sent first (its create,
  // its latest text, its fields), so the Trash holds the note as it was, and
  // Restore brings that back. Only an older queued delete is superseded.
  if (incoming.kind === "delete") {
    return { ...none, remove: existing.filter((o) => o.kind === "delete").map((o) => o.id) };
  }

  // A note not on the server yet: its create carries the text and the title.
  const create = existing.find((o) => o.kind === "create");
  if (
    create &&
    (incoming.kind === "content" || (incoming.kind === "field" && CREATE_ABSORBS_FIELDS.has(incoming.field ?? "")))
  ) {
    return { ...none, absorbInto: create.id };
  }

  const remove: Id[] = [];
  // Out of Trash: a queued delete no longer applies.
  if (incoming.kind === "restore") {
    for (const o of existing) if (o.kind === "delete") remove.push(o.id);
  }
  // Deleted for good: nothing else queued for it matters any more.
  if (incoming.kind === "purge") {
    for (const o of existing) if (o.kind === "content" || o.kind === "field" || o.kind === "restore") remove.push(o.id);
  }

  // Same kind (and field): the newer op replaces the older one.
  const same = existing.filter(
    (o) =>
      !remove.includes(o.id) &&
      o.kind === incoming.kind &&
      (o.kind !== "field" || o.field === incoming.field) &&
      (o.kind !== "content" || contentReplaces(o.baseVersion, incoming.baseVersion)),
  );
  const replace = same.length ? same[same.length - 1].id : null;
  for (const o of same.slice(0, -1)) remove.push(o.id);
  return { remove, replace, absorbInto: null };
}

/**
 * One pass over the queue, oldest op first: decides which ops may be sent now
 * and when the next pass is worth running.
 *
 *   const gate = new QueuePassGate(Date.now());
 *   for (const op of ops) {
 *     if (!gate.mayRun(op.noteId, op.retryCount, op.lastAttempt)) continue;
 *     try { await send(op); } catch { gate.failed(op.noteId, op.retryCount + 1); }
 *   }
 *   if (Number.isFinite(gate.nextWakeupMs)) scheduleRetry(gate.nextWakeupMs);
 */
export class QueuePassGate {
  private blocked = new Set<string>();
  /** Milliseconds until the earliest op held back by its backoff may go (Infinity: none). */
  nextWakeupMs = Infinity;

  constructor(
    private readonly now: number,
    /** Ignore backoff (sign-out, "Retry now"): every op may go, in order. */
    private readonly force = false,
  ) {}

  /** May this op be sent now? An op that may not blocks the rest of its note for this pass. */
  mayRun(noteId: string, retryCount: number, lastAttempt: number | null | undefined): boolean {
    if (this.blocked.has(noteId)) return false;
    if (!this.force) {
      const wait = backoffWaitLeft(retryCount, lastAttempt, this.now);
      if (wait > 0) {
        this.blocked.add(noteId);
        this.nextWakeupMs = Math.min(this.nextWakeupMs, wait);
        return false;
      }
    }
    return true;
  }

  /** The op failed (now at `retryCount` failures): the note waits; the rest of the queue goes on. */
  failed(noteId: string, retryCount: number): void {
    this.blocked.add(noteId);
    this.nextWakeupMs = Math.min(this.nextWakeupMs, queueBackoffMs(retryCount));
  }

  /** Hold the rest of this note's ops for this pass without counting a failure. */
  hold(noteId: string): void {
    this.blocked.add(noteId);
  }
}

/** A delete answered "not found": the note is already gone on the server, so the delete is done. */
export function deleteAlreadyDone(r: { success?: boolean; error?: string } | null | undefined): boolean {
  if (!r || r.success) return false;
  return r.error === "Note not found" || r.error === "not_found";
}

/** The overall sync state shown for a space (and, per note, for one note). */
export type SyncStatus = "synced" | "waiting" | "problem";

/** Summarise queued ops' failure counts as one status. */
export function queueStatus(retryCounts: Iterable<number>): SyncStatus {
  let any = false;
  for (const r of retryCounts) {
    if (isSyncProblem(r)) return "problem";
    any = true;
  }
  return any ? "waiting" : "synced";
}
