import { describe, expect, it, vi } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import type { ApiClient } from "@justnoted/api-client";
import { SpaceStore } from "./space-store";
import { SyncEngine } from "./engine";
import { memoryDb } from "./test-db";
import { recordLocalState } from "../collab/collab-store";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const note = (id: string, over: Partial<CombinedNote> = {}): CombinedNote => ({
  id, author: "u", title: id, content: "", isPinned: false, isPrivate: true, isCollapsed: false,
  order: 1, createdAt: 1, updatedAt: 1, source: "supabase", contentFormat: "markdown", version: 1, ...over,
});

type Saves = { id: string; body: any }[];
function setup(kind: "account", save: (id: string, body: any, call: number) => any, list: () => CombinedNote[] | null = () => []) {
  const store = new SpaceStore(memoryDb(), kind === "account" ? "supabase" : "redis", kind === "account" ? "u" : null, uuid);
  const saves: Saves = [];
  let call = 0;
  const ok = (extra = {}) => ({ ok: true, status: 200, success: true, ...extra });
  const api = {
    notes: {
      save: async (id: string, body: any) => (saves.push({ id, body }), save(id, body, call++)),
      create: vi.fn(async () => ok({ note: {} })),
      fields: vi.fn(async () => ok()),
      trash: vi.fn(async () => ok()),
      restore: vi.fn(async () => ok()),
      purge: vi.fn(async () => ok()),
      listTrash: vi.fn(async () => ok({ notes: [] })),
    },
  } as unknown as ApiClient;
  const engine = new SyncEngine({
    kind, store, api, uuid, saveDelayMs: 0,
    fetchList: async () => {
      const l = list();
      return l ? { notes: l } : null;
    },
  });
  return { store, engine, saves, api };
}

describe("SyncEngine (account)", () => {
  it("background save: CAS on the base (the copy id is fixed in the outbox, not sent)", async () => {
    const { store, engine, saves } = setup("account", () => ({ ok: true, status: 200, version: 4 }));
    store.replaceNotes([note("a", { content: "x", version: 3 })]);
    engine.edit("a", "x!");
    expect(store.outbox()[0].copy!.id).toMatch(/^0{8}-/);
    await engine.drain();
    expect(saves).toHaveLength(1);
    expect(saves[0].body).toMatchObject({ content: "x!", baseVersion: 3 });
    expect(saves[0].body.conflictCopy).toBeUndefined();
    expect(store.outbox()).toEqual([]);
    expect(store.getNote("a")).toMatchObject({ version: 4, content: "x!" });
  });

  it("a collaborative note's save carries its Yjs doc (merged by the server: no conflicted copy here)", async () => {
    const { store, engine, saves } = setup("account", () => ({ ok: true, status: 200, version: 7, merged: true }));
    store.replaceNotes([note("a", { content: "x", version: 3 })]);
    recordLocalState(store, "a", { noteId: "a" }, "DOCSTATE");
    engine.foregroundNoteId = "a";
    engine.edit("a", "x and more");
    await engine.drain();
    expect(saves).toHaveLength(1);
    expect(saves[0].body).toMatchObject({ content: "x and more", baseVersion: 3, collabState: "DOCSTATE" });
    // The copy id fixed at enqueue: if the server has no doc any more, a conflict makes one copy, as on the web.
    expect(saves[0].body.conflictCopy).toMatchObject({ id: expect.any(String), stamp: expect.any(String) });
    expect(store.outbox()).toEqual([]);
    expect(store.allNotes()).toHaveLength(1);
    expect(store.getNote("a")).toMatchObject({ version: 7, content: "x and more" });
  });

  it("a collaborative note's save offline stays queued and goes with the doc on reconnect", async () => {
    let online = false;
    const { store, engine, saves } = setup("account", () => (online ? { ok: true, status: 200, version: 4, merged: true } : { ok: false, status: 0, error: "Network request failed" }));
    store.replaceNotes([note("a", { content: "x", version: 3 })]);
    recordLocalState(store, "a", { noteId: "a" }, "S1");
    engine.edit("a", "offline 1");
    await engine.drain();
    recordLocalState(store, "a", { noteId: "a" }, "S2");
    engine.edit("a", "offline 2");
    online = true;
    store.wakeOutbox();
    await engine.drain();
    expect(saves.at(-1)!.body).toMatchObject({ content: "offline 2", collabState: "S2" });
    expect(store.outbox()).toEqual([]);
  });

  it("foreground conflict: server text saved as a copy, ours retried on the server's version", async () => {
    const server = note("a", { content: "edited on web", title: "Plan", version: 5 });
    const { store, engine, saves } = setup("account", (_id, body, call) =>
      call === 0
        ? { ok: false, status: 409, error: "conflict", body: { success: false, conflict: true, current: server } }
        : { ok: true, status: 200, version: 6 },
    );
    store.replaceNotes([note("a", { content: "orig", title: "Plan", version: 4 })]);
    engine.foregroundNoteId = "a";
    engine.edit("a", "typed on phone");
    await engine.drain();
    expect(saves.map((s) => s.body.baseVersion)).toEqual([4, 5]);
    expect(saves[0].body.conflictCopy).toBeUndefined();
    expect(store.getNote("a")).toMatchObject({ content: "typed on phone", version: 6 });
    const copy = store.allNotes().find((x) => x.id !== "a")!;
    expect(copy.content).toBe("edited on web");
    expect(copy.title).toMatch(/^Plan \(conflicted copy, /);
    // The copy is queued as a create.
    await engine.drain();
    expect(store.outbox()).toEqual([]);
  });

  it("foreground conflict with the same text just adopts the server version", async () => {
    const server = note("a", { content: "same", version: 9 });
    const { store, engine, saves } = setup("account", () => ({ ok: false, status: 409, error: "c", body: { current: server } }));
    store.replaceNotes([note("a", { content: "old", version: 4 })]);
    engine.foregroundNoteId = "a";
    engine.edit("a", "same");
    await engine.drain();
    expect(saves).toHaveLength(1);
    expect(store.getNote("a")).toMatchObject({ version: 9 });
    expect(store.allNotes()).toHaveLength(1);
  });

  it("a note deleted elsewhere keeps the typing as a (recovered) note", async () => {
    const { store, engine } = setup("account", () => ({ ok: false, status: 404, error: "not_found" }));
    store.replaceNotes([note("a", { content: "x", title: "Diary" })]);
    const moved = vi.fn();
    engine.on({ moved });
    engine.edit("a", "precious words");
    await engine.drain();
    const notes = store.allNotes();
    expect(notes.map((x) => x.title)).toEqual(["Diary (recovered)"]);
    expect(notes[0].content).toBe("precious words");
    expect(moved).toHaveBeenCalledWith("a", notes[0].id);
  });

  it("offline: the save stays queued, backs off, and goes when woken", async () => {
    let online = false;
    const { store, engine, saves } = setup("account", () => (online ? { ok: true, status: 200, version: 2 } : { ok: false, status: 0, error: "offline" }));
    store.replaceNotes([note("a")]);
    engine.edit("a", "offline text");
    await engine.drain();
    expect(store.outbox()).toHaveLength(1);
    expect(engine.offline).toBe(true);
    expect(store.getNote("a")!.content).toBe("offline text");
    online = true;
    engine.wake();
    await engine.drain();
    expect(store.outbox()).toEqual([]);
    expect(saves).toHaveLength(2);
  });

  it("flight mode: unreachable sends never count as failures, never 'Sync problem'", async () => {
    const { store, engine } = setup("account", () => ({ ok: false, status: 0, error: "Network request failed" }));
    store.replaceNotes([note("a")]);
    engine.edit("a", "typed in flight mode");
    // NetInfo may still say "connected" for a moment: still not a failure.
    for (let i = 0; i < 6; i++) {
      engine.wake();
      await engine.drain();
    }
    expect(store.outbox()[0].attempts).toBe(0);
    expect(engine.syncState("a")).toBe("waiting");
    expect(engine.status()).toBe("waiting");
    engine.setNetwork(false);
    for (let i = 0; i < 4; i++) await engine.drain();
    expect(store.outbox()[0].attempts).toBe(0);
    expect(engine.syncState("a")).toBe("waiting");
  });

  it("online server errors still count, and show 'Sync problem' after the web's limit", async () => {
    const { store, engine } = setup("account", () => ({ ok: false, status: 500, error: "HTTP 500" }));
    store.replaceNotes([note("a")]);
    engine.edit("a", "x");
    for (let i = 0; i < 4; i++) {
      engine.wake();
      await engine.drain();
    }
    expect(engine.syncState("a")).toBe("problem");
  });

  it("pending deletes: hidden until a list confirms them, then cleared", async () => {
    let live = [note("a"), note("b")];
    const { store, engine, api } = setup("account", () => ({ ok: true, status: 200 }), () => live);
    store.replaceNotes(live);
    engine.remove("a");
    expect(engine.notes().find((x) => x.id === "a")!.deletedAt).toBeTruthy();
    await engine.drain();
    expect(api.notes.trash).toHaveBeenCalledWith("a");
    // A list read before the delete landed: still hidden.
    await engine.refresh();
    expect(engine.notes().find((x) => x.id === "a")?.deletedAt).toBeTruthy();
    live = [note("b")];
    await engine.refresh();
    expect(store.isPendingDelete("a")).toBe(false);
    expect(engine.notes().map((x) => x.id)).toEqual(["b"]);
  });
});

describe("save debounce", () => {
  it("continuous typing still saves within the max wait", async () => {
    vi.useFakeTimers();
    try {
      let t = 0;
      const store = new SpaceStore(memoryDb(), "supabase", "u", uuid);
      const saves: string[] = [];
      const api = { notes: { save: async (_id: string, b: any) => (saves.push(b.content), { ok: true, status: 200, version: 2 }) } } as unknown as ApiClient;
      const engine = new SyncEngine({ kind: "account", store, api, uuid, saveDelayMs: 1000, now: () => t, fetchList: async () => null });
      store.replaceNotes([note("a")]);
      // A keystroke every 300 ms for 8 s: the 1 s debounce alone would never fire.
      for (let i = 0; i < 27; i++) {
        engine.edit("a", "x".repeat(i + 1));
        t += 300;
        await vi.advanceTimersByTimeAsync(300);
      }
      expect(saves.length).toBeGreaterThanOrEqual(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("standalone", () => {
  it("local notes: written to SQLite only, nothing queued, nothing sent", async () => {
    const store = new SpaceStore(memoryDb(), "redis", null, uuid, true);
    const api = new Proxy({}, { get: () => { throw new Error("no network in local mode"); } }) as unknown as ApiClient;
    const engine = new SyncEngine({ kind: "local", store, api, uuid, fetchList: async () => { throw new Error("no fetch"); } });
    engine.create(note("l1", { source: "redis", content: "" }));
    engine.edit("l1", "on the phone only");
    engine.setFields("l1", { title: "Mine", isPinned: true });
    await engine.drain();
    await engine.refresh();
    expect(store.outbox()).toEqual([]);
    expect(store.getNote("l1")).toMatchObject({ content: "on the phone only", title: "Mine", isPinned: true });
    expect(engine.syncState(store.getNote("l1")!.id)).toBe("synced");
    engine.remove("l1");
    expect(store.getNote("l1")).toBeNull();
  });

  it("a server without /api/v1: the account's writes stay queued, no salvage, no Sync problem", async () => {
    const { store, engine, saves } = setup("account", () => ({ ok: false, status: 503, error: "api_unavailable" }));
    store.replaceNotes([note("a", { content: "x", version: 2 })]);
    engine.foregroundNoteId = "a";
    for (let i = 0; i < 8; i++) {
      engine.edit("a", `x ${i}`);
      engine.wake();
      await engine.drain();
    }
    expect(engine.serverNotReady).toBe(true);
    expect(store.allNotes().map((n) => n.id)).toEqual(["a"]); // no "(recovered)" copies
    expect(store.outbox()).toHaveLength(1);
    expect(store.outbox()[0].attempts).toBe(0);
    expect(engine.syncState("a")).toBe("waiting");
    expect(store.getNote("a")!.content).toBe("x 7");
    expect(saves.length).toBeGreaterThan(0);
  });

  it("queued renames survive a refresh of the server list", async () => {
    const { store, engine, api } = setup("account", () => ({ ok: false, status: 503, error: "api_unavailable" }), () => [note("a", { title: "Old", version: 2 })]);
    (api.notes.fields as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 503, error: "api_unavailable" });
    store.replaceNotes([note("a", { title: "Old", version: 2 })]);
    engine.setFields("a", { title: "New", isPinned: true });
    await engine.drain();
    await engine.refresh();
    expect(store.getNote("a")).toMatchObject({ title: "New", isPinned: true });
  });
});

describe("SyncEngine: a server that refuses every sign-in", () => {
  it("refreshes the token once, then waits instead of looping refresh → 401", async () => {
    let t = 1_000_000;
    const store = new SpaceStore(memoryDb(), "supabase", "u", uuid);
    const refreshAuth = vi.fn(async () => true);
    const saves: unknown[] = [];
    const api = { notes: { save: async () => (saves.push(1), { ok: false, status: 401, error: "User not authenticated" }) } } as unknown as ApiClient;
    const engine = new SyncEngine({ kind: "account", store, api, uuid, saveDelayMs: 0, now: () => t, refreshAuth, fetchList: async () => ({ notes: [] }) });
    store.replaceNotes([note("a", { content: "x", version: 1 })]);
    engine.edit("a", "x!");
    await engine.drain();
    await new Promise((r) => setTimeout(r, 0));
    // Retried (past the write's own back-off) while still inside the cool-down: no new refresh.
    for (let i = 0; i < 2; i++) {
      t += 25_000;
      await engine.drain();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(saves.length, "the write was retried").toBeGreaterThan(1);
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(store.outbox()).toHaveLength(1); // still queued, nothing lost
    // Past the cool-down: one more refresh.
    t += 25_000;
    await engine.drain();
    await new Promise((r) => setTimeout(r, 0));
    expect(refreshAuth).toHaveBeenCalledTimes(2);
  });
});

