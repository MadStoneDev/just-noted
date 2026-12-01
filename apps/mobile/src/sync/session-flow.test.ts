// Safe sign-out, account switching and "nothing lands in the wrong account".
import { describe, expect, it, vi } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { SpaceStore } from "./space-store";
import { SyncEngine } from "./engine";
import { FakeServer } from "./fake-server";
import { editTarget, writeParkedEdit } from "./route-edit";
import { SIGN_OUT_ANYWAY, prepareSignOut, prepareSwitch, signOutWarning } from "./session-flow";
import { memoryDb } from "./test-db";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const note = (id: string, author: string, over: Partial<CombinedNote> = {}): CombinedNote => ({
  id, author, title: id, content: `${id} v1`, isPinned: false, isPrivate: true, isCollapsed: false,
  order: 1, createdAt: 1, updatedAt: 1, source: "supabase", contentFormat: "markdown", version: 1, ...over,
});

/** One account on the phone: its own file (store), its own server-side view, its own engine. */
function account(id: string, ids: string[]) {
  const server = new FakeServer(id);
  for (const x of ids) server.seed(note(x, id));
  const db = memoryDb();
  const make = () => new SyncEngine({ kind: "account", store: new SpaceStore(db, "supabase", id, uuid), api: server.api(), uuid, saveDelayMs: 0, fetchList: () => server.list() });
  return { id, server, db, make, store: () => new SpaceStore(db, "supabase", id, uuid) };
}

describe("safe sign-out", () => {
  it("flushes the editor first, sends the outbox, then may sign out without asking again", async () => {
    const a = account(A, ["n1"]);
    const engine = a.make();
    await engine.refresh();
    const order: string[] = [];
    // The editor's last keystrokes arrive during the flush.
    const flushEditor = vi.fn(async () => {
      order.push("flush");
      engine.edit("n1", "typed just before sign-out");
    });
    const check = await prepareSignOut({ flushEditor, engine, online: () => true });
    expect(order).toEqual(["flush"]);
    expect(check).toEqual({ ready: true, unsynced: 0, offline: false, problem: false });
    expect(a.server.notes.get("n1")!.content).toBe("typed just before sign-out");
  });

  it("offline with unsynced edits: refused until 'Sign out anyway', and the edits stay parked in the account's file", async () => {
    const a = account(A, ["n1", "n2"]);
    const engine = a.make();
    await engine.refresh();
    a.server.online = false;
    engine.setNetwork(false);
    engine.edit("n1", "offline 1");
    engine.edit("n2", "offline 2");
    const check = await prepareSignOut({ flushEditor: async () => {}, engine, online: () => false });
    expect(check).toMatchObject({ ready: false, unsynced: 2, offline: true });
    const w = signOutWarning(check);
    expect(w.title).toBe("You're offline");
    expect(w.message).toContain("2 notes have changes that haven't synced");
    expect(w.message).toContain("stay on this phone");
    expect(SIGN_OUT_ANYWAY).toBe("Sign out anyway");

    // "Sign out anyway": the engine stops; the file is left as it is.
    engine.stop();
    // Later the same account signs in again (online): its parked edits go up.
    a.server.online = true;
    const again = a.make();
    expect(again.store.outbox()).toHaveLength(2);
    await again.syncNow();
    expect(a.server.notes.get("n1")!.content).toBe("offline 1");
    expect(a.server.notes.get("n2")!.content).toBe("offline 2");
    again.stop();
  });

  it("online but the server keeps refusing: not ready, reported as a sync problem", async () => {
    const a = account(A, ["n1"]);
    const store = a.store();
    const api = a.server.api();
    (api.notes as { save: unknown }).save = async () => ({ ok: false, status: 500, error: "boom" });
    let t = 0;
    const engine = new SyncEngine({ kind: "account", store, api, uuid, saveDelayMs: 0, now: () => (t += 10 * 60_000), fetchList: () => a.server.list() });
    await engine.refresh();
    engine.edit("n1", "x");
    for (let i = 0; i < 3; i++) {
      engine.wake();
      await engine.drain();
    }
    const check = await prepareSignOut({ flushEditor: async () => {}, engine, online: () => true });
    expect(check).toMatchObject({ ready: false, unsynced: 1, offline: false, problem: true });
    expect(signOutWarning(check).message).toContain("after several tries");
    engine.stop();
  });

  it("offline with nothing unsynced still asks (the server can't be told)", async () => {
    const a = account(A, ["n1"]);
    const engine = a.make();
    await engine.refresh();
    engine.setNetwork(false);
    const check = await prepareSignOut({ flushEditor: async () => {}, engine, online: () => false });
    expect(check).toMatchObject({ ready: false, unsynced: 0, offline: true });
    expect(signOutWarning(check).message).toContain("signed out on this phone only");
  });
});

describe("two accounts on one phone", () => {
  it("switching back and forth mid-edit: every edit lands in its own account, none in the other", async () => {
    const a = account(A, ["a1"]);
    const b = account(B, ["b1"]);
    let active: SyncEngine = a.make();
    await active.refresh();

    // Typing in A's note; the switch flushes the editor, which hands over the last keystrokes.
    active.edit("a1", "a typing");
    await prepareSwitch({ flushEditor: async () => void active.edit("a1", "a typing, last keys"), engine: active, online: () => true });
    expect(a.server.notes.get("a1")!.content).toBe("a typing, last keys");
    active.stop();

    // B is active now. A late change for A's note (the WebView answered after the switch):
    const late = note("a1", A);
    const target = editTarget(late, B);
    expect(target).toEqual({ kind: "other-account", accountId: A });
    expect(writeParkedEdit(a.store(), "a1", "a typing, very late", 5)).toBe(true);
    // Even sent straight to B's engine it would be refused: B has no such note.
    active = b.make();
    await active.refresh();
    expect(active.edit("a1", "wrong account")).toBe(false);
    active.edit("b1", "b typing");
    await active.syncNow();
    expect(active.store.outbox()).toEqual([]);

    // Nothing of A's ever reached B's server, or B's outbox.
    expect([...b.server.notes.keys()]).toEqual(["b1"]);
    expect(b.server.calls.some((c) => c.includes("a1"))).toBe(false);
    expect(b.server.notes.get("b1")!.content).toBe("b typing");

    // Back to A: the late change was waiting in A's own outbox and goes to A's server.
    await prepareSwitch({ flushEditor: async () => {}, engine: active, online: () => true });
    active.stop();
    active = a.make();
    expect(active.store.outbox().map((o) => o.noteId)).toEqual(["a1"]);
    await active.syncNow();
    expect(a.server.notes.get("a1")!.content).toBe("a typing, very late");
    expect(a.server.calls.some((c) => c.includes("b1"))).toBe(false);
    // Each account's last place is its own.
    a.store().setMeta("activeNoteId", "a1");
    b.store().setMeta("activeNoteId", "b1");
    expect(a.store().getMeta("activeNoteId")).toBe("a1");
    expect(b.store().getMeta("activeNoteId")).toBe("b1");
    active.stop();
  });

  it("switching offline: A's unsynced edits wait in A's outbox while B is used, and go when A is back online", async () => {
    const a = account(A, ["a1"]);
    const b = account(B, ["b1"]);
    a.server.online = false;
    b.server.online = false;
    let active = a.make();
    active.setNetwork(false);
    a.store().replaceNotes([note("a1", A)]);
    active.edit("a1", "a offline");
    await prepareSwitch({ flushEditor: async () => {}, engine: active, online: () => false });
    active.stop();
    active = b.make();
    active.setNetwork(false);
    b.store().replaceNotes([note("b1", B)]);
    active.edit("b1", "b offline");
    expect(active.store.outbox().map((o) => o.noteId)).toEqual(["b1"]);
    expect(a.store().outbox().map((o) => o.noteId)).toEqual(["a1"]);
    active.stop();
    a.server.online = true;
    active = a.make();
    await active.syncNow();
    expect(a.server.notes.get("a1")!.content).toBe("a offline");
    expect(b.server.notes.get("b1")!.content).toBe("b1 v1"); // B's edit waits for B
    active.stop();
  });

  it("local notes always stay local; an account note with no account active is written nowhere", () => {
    expect(editTarget({ source: "redis", author: "" }, A)).toEqual({ kind: "active" });
    expect(editTarget({ source: "supabase", author: A }, A)).toEqual({ kind: "active" });
    expect(editTarget({ source: "supabase", author: "" }, null)).toEqual({ kind: "nowhere" });
    expect(editTarget({ source: "supabase", author: "not-an-id" }, B)).toEqual({ kind: "nowhere" });
  });
});
