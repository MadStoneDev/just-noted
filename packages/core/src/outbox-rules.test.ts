import { describe, expect, it } from "vitest";
import {
  QUEUE_BACKOFF_BASE_MS,
  QUEUE_BACKOFF_MAX_MS,
  QUEUE_PROBLEM_RETRIES,
  QueuePassGate,
  backoffWaitLeft,
  collapseQueued,
  deleteAlreadyDone,
  isSyncProblem,
  queueBackoffMs,
  queueStatus,
  type QueueOpView,
} from "./outbox-rules";

const op = (id: string, kind: QueueOpView<string>["kind"], extra: Partial<QueueOpView<string>> = {}): QueueOpView<string> => ({
  id,
  kind,
  ...extra,
});

describe("backoff", () => {
  it("doubles from the base and is capped", () => {
    expect(queueBackoffMs(0)).toBe(0);
    expect(queueBackoffMs(1)).toBe(QUEUE_BACKOFF_BASE_MS);
    expect(queueBackoffMs(2)).toBe(QUEUE_BACKOFF_BASE_MS * 2);
    expect(queueBackoffMs(3)).toBe(QUEUE_BACKOFF_BASE_MS * 4);
    expect(queueBackoffMs(50)).toBe(QUEUE_BACKOFF_MAX_MS);
  });

  it("wait left counts from the last attempt", () => {
    expect(backoffWaitLeft(0, 1000, 1000)).toBe(0);
    expect(backoffWaitLeft(1, 1000, 1000)).toBe(QUEUE_BACKOFF_BASE_MS);
    expect(backoffWaitLeft(1, 1000, 1000 + QUEUE_BACKOFF_BASE_MS + 1)).toBe(0);
    expect(backoffWaitLeft(2, null, 5)).toBe(0);
  });

  it("sync problem after QUEUE_PROBLEM_RETRIES failures, never before", () => {
    expect(isSyncProblem(QUEUE_PROBLEM_RETRIES - 1)).toBe(false);
    expect(isSyncProblem(QUEUE_PROBLEM_RETRIES)).toBe(true);
    expect(queueStatus([])).toBe("synced");
    expect(queueStatus([0, 1])).toBe("waiting");
    expect(queueStatus([0, QUEUE_PROBLEM_RETRIES])).toBe("problem");
  });
});

describe("collapseQueued", () => {
  it("a delete keeps the queued create, latest text and fields: they reach the server's Trash first (audit 2026-12-16)", () => {
    const d = collapseQueued([op("c", "create"), op("u", "content", { baseVersion: 1 }), op("t", "field", { field: "title" })], { kind: "delete" });
    expect(d).toEqual({ remove: [], replace: null, absorbInto: null });
  });

  it("a delete supersedes only an older queued delete", () => {
    const d = collapseQueued([op("u", "content", { baseVersion: 1 }), op("d", "delete")], { kind: "delete" });
    expect(d).toEqual({ remove: ["d"], replace: null, absorbInto: null });
  });

  it("a queued create absorbs content and the title, but not other fields", () => {
    const q = [op("c", "create")];
    expect(collapseQueued(q, { kind: "content", baseVersion: 1 }).absorbInto).toBe("c");
    expect(collapseQueued(q, { kind: "field", field: "title" }).absorbInto).toBe("c");
    expect(collapseQueued(q, { kind: "field", field: "isPinned" })).toEqual({ remove: [], replace: null, absorbInto: null });
  });

  it("content replaces content from the same base only", () => {
    expect(collapseQueued([op("u1", "content", { baseVersion: 3 })], { kind: "content", baseVersion: 3 }).replace).toBe("u1");
    expect(collapseQueued([op("u1", "content", { baseVersion: 3 })], { kind: "content", baseVersion: 4 }).replace).toBeNull();
    // An entry from an older build (no base) is replaced.
    expect(collapseQueued([op("u1", "content")], { kind: "content", baseVersion: 4 }).replace).toBe("u1");
  });

  it("several same-base edits: the newest is replaced, the rest removed", () => {
    const d = collapseQueued([op("a", "content", { baseVersion: 2 }), op("b", "content", { baseVersion: 2 })], { kind: "content", baseVersion: 2 });
    expect(d).toEqual({ remove: ["a"], replace: "b", absorbInto: null });
  });

  it("a field replaces the same field only", () => {
    const q = [op("t", "field", { field: "title" }), op("p", "field", { field: "isPinned" })];
    expect(collapseQueued(q, { kind: "field", field: "isPinned" }).replace).toBe("p");
    expect(collapseQueued(q, { kind: "field", field: "isPrivate" }).replace).toBeNull();
  });

  it("restore drops a queued delete; purge drops edits and restores", () => {
    expect(collapseQueued([op("d", "delete")], { kind: "restore" }).remove).toEqual(["d"]);
    const d = collapseQueued([op("d", "delete"), op("r", "restore"), op("u", "content"), op("f", "field", { field: "title" })], { kind: "purge" });
    expect(d.remove.sort()).toEqual(["f", "r", "u"]);
  });
});

describe("QueuePassGate", () => {
  it("keeps a note's ops in order behind a waiting op, without holding up other notes", () => {
    const now = 100_000;
    const gate = new QueuePassGate(now);
    expect(gate.mayRun("a", 2, now - 1000)).toBe(false); // still backing off
    expect(gate.mayRun("a", 0, null)).toBe(false); // behind it
    expect(gate.mayRun("b", 0, null)).toBe(true);
    expect(gate.nextWakeupMs).toBe(queueBackoffMs(2) - 1000);
  });

  it("a failure blocks the note for the pass; force ignores backoff", () => {
    const gate = new QueuePassGate(0);
    expect(gate.mayRun("a", 0, null)).toBe(true);
    gate.failed("a", 1);
    expect(gate.mayRun("a", 0, null)).toBe(false);
    expect(gate.nextWakeupMs).toBe(QUEUE_BACKOFF_BASE_MS);
    expect(new QueuePassGate(10, true).mayRun("x", 5, 9)).toBe(true);
  });
});

describe("deleteAlreadyDone", () => {
  it("a not-found answer to a delete counts as done", () => {
    expect(deleteAlreadyDone({ success: false, error: "not_found" })).toBe(true);
    expect(deleteAlreadyDone({ success: false, error: "Note not found" })).toBe(true);
    expect(deleteAlreadyDone({ success: false, error: "boom" })).toBe(false);
    expect(deleteAlreadyDone({ success: true })).toBe(false);
    expect(deleteAlreadyDone(null)).toBe(false);
  });
});
