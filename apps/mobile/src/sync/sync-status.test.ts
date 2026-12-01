import { describe, expect, it } from "vitest";
import { isRejection, noteSyncView, type NoteSyncInput } from "./sync-status";

const base: NoteSyncInput = { ops: 0, attempts: 0, lastError: null, sending: false, online: true, serverNotReady: false, accountOps: 0, problemAfter: 3 };
const v = (p: Partial<NoteSyncInput>) => noteSyncView({ ...base, ...p });

describe("noteSyncView", () => {
  it("synced: the accent, no Sync now", () => {
    expect(v({})).toMatchObject({ label: "Synced", tone: "accent", canSyncNow: false });
  });
  it("offline with changes: the grey waiting cloud, the plain-words sentence, no Sync now", () => {
    const r = v({ ops: 1, online: false, accountOps: 3, attempts: 0 });
    expect(r).toMatchObject({ label: "Waiting to sync", tone: "muted", icon: "pending", title: "You're offline", canSyncNow: false });
    expect(r.body).toBe("This note is saved on your phone and will sync when you're back online. 3 changes waiting to sync.");
  });
  it("sending or queued: Saving…, grey", () => {
    expect(v({ ops: 1, sending: true })).toMatchObject({ label: "Saving…", tone: "muted", canSyncNow: false });
    expect(v({ ops: 1 })).toMatchObject({ label: "Saving…", tone: "muted", canSyncNow: true });
  });
  it("a failed attempt that will retry: amber Not saved", () => {
    expect(v({ ops: 1, attempts: 1, lastError: "HTTP 503" })).toMatchObject({ label: "Not saved", tone: "amber" });
  });
  it("repeated failures while online: amber Sync problem, with the error", () => {
    const r = v({ ops: 1, attempts: 3, lastError: "HTTP 500" });
    expect(r).toMatchObject({ label: "Sync problem", tone: "amber", canSyncNow: true });
    expect(r.body).toContain("HTTP 500");
  });
  it("a refused change: amber Sync problem at once", () => {
    expect(v({ ops: 1, attempts: 1, lastError: "Invalid data" })).toMatchObject({ label: "Sync problem", tone: "amber", title: "The server refused this change" });
  });
  it("offline wins over old failures: never a problem without a connection", () => {
    expect(v({ ops: 1, attempts: 5, lastError: "HTTP 500", online: false })).toMatchObject({ tone: "muted", title: "You're offline" });
  });
  it("server without /api/v1: grey waiting, never a problem", () => {
    expect(v({ ops: 2, attempts: 0, serverNotReady: true })).toMatchObject({ label: "Waiting to sync", tone: "muted" });
  });
  it("one change, singular", () => {
    expect(v({ ops: 1, online: false, accountOps: 1 }).body).toContain("1 change waiting to sync");
  });
});

describe("isRejection", () => {
  it("4xx refusals, not auth / rate limits / server errors", () => {
    expect(isRejection("Invalid title")).toBe(true);
    expect(isRejection("HTTP 400")).toBe(true);
    expect(isRejection("HTTP 401")).toBe(false);
    expect(isRejection("HTTP 429")).toBe(false);
    expect(isRejection("HTTP 500")).toBe(false);
    expect(isRejection("api_unavailable")).toBe(false);
    expect(isRejection(null)).toBe(false);
  });
});

import { noteDot } from "./sync-status";

describe("noteDot (the web's status dot)", () => {
  const acct = { title: "A", source: "supabase" };
  it("green, grey, amber, red", () => {
    expect(noteDot(acct, "synced", true).kind).toBe("cloud");
    expect(noteDot({ title: "A", source: "redis" }, "synced", true).kind).toBe("local");
    expect(noteDot(acct, "waiting", true)).toMatchObject({ kind: "pending", label: "Not synced yet" });
    expect(noteDot(acct, "waiting", false)).toMatchObject({ kind: "pending", label: "Waiting for a connection" });
    expect(noteDot(acct, "problem", true)).toMatchObject({ kind: "pending", label: "Sync problem" });
    expect(noteDot({ title: "A (conflicted copy, 3 Dec 10:00)", source: "supabase" }, "synced", true).kind).toBe("conflict");
  });
});
