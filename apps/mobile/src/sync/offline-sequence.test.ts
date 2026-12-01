// Milestone (c): a whole offline session against a fake server, then reconnect.
// The phone (airplane mode) edits three notes, deletes one, edits one the web
// also changed, and edits one the web deleted; then the connection comes back.
import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { SpaceStore } from "./space-store";
import { SyncEngine } from "./engine";
import { FakeServer } from "./fake-server";
import { memoryDb } from "./test-db";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const ACCT = "11111111-1111-4111-8111-111111111111";
const note = (id: string, over: Partial<CombinedNote> = {}): CombinedNote => ({
  id, author: ACCT, title: id.toUpperCase(), content: `${id} original`, isPinned: false, isPrivate: true, isCollapsed: false,
  order: 1, createdAt: 1, updatedAt: 1, source: "supabase", contentFormat: "markdown", version: 1, ...over,
});

function phoneAndServer() {
  const server = new FakeServer(ACCT);
  for (const id of ["a", "b", "c", "d", "e", "f"]) server.seed(note(id));
  const store = new SpaceStore(memoryDb(), "supabase", ACCT, uuid);
  const engine = new SyncEngine({ kind: "account", store, api: server.api(), uuid, saveDelayMs: 0, fetchList: () => server.list() });
  return { server, store, engine };
}

/** Airplane mode off: what the provider does when NetInfo reports a connection. */
async function reconnect(server: FakeServer, engine: SyncEngine) {
  server.online = true;
  engine.setNetwork(true);
  await engine.syncNow();
}

const titles = (notes: CombinedNote[]) => notes.filter((x) => !x.deletedAt).map((x) => x.title).sort();

describe("offline session, then reconnect", () => {
  it("edit three, delete one, edit one the web changed, edit one the web deleted: all land, nothing lost or doubled", async () => {
    const { server, store, engine } = phoneAndServer();
    await engine.refresh();
    expect(engine.notes()).toHaveLength(6);

    // Airplane mode.
    server.online = false;
    engine.setNetwork(false);
    engine.edit("a", "a typed offline");
    engine.edit("b", "b typed offline");
    engine.edit("c", "c typed offline");
    engine.edit("c", "c typed offline, more"); // collapses into one save
    engine.remove("d");
    engine.edit("e", "e typed on the phone");
    engine.edit("f", "f typed on the phone");
    for (let i = 0; i < 6; i++) await engine.drain(); // timers firing while offline
    // Meanwhile on the web (online): E changed, F deleted.
    server.online = true;
    server.webEdit("e", "e changed on the web");
    server.webTrash("f");
    server.online = false;

    // Offline is "waiting", never "Sync problem"; nothing was sent.
    expect(engine.status()).toBe("waiting");
    expect(store.outbox().every((o) => o.attempts === 0)).toBe(true);
    expect(server.calls.filter((c) => !c.startsWith("list"))).toEqual([]);
    expect(store.outbox().filter((o) => o.noteId === "c")).toHaveLength(1);
    expect(engine.unsyncedCount()).toBe(6);
    // The phone shows its own text the whole time.
    expect(store.getNote("e")!.content).toBe("e typed on the phone");
    expect(engine.notes().find((x) => x.id === "d")!.deletedAt).toBeTruthy();

    await reconnect(server, engine);

    // Server: the three edits landed; D is in Trash.
    expect(server.notes.get("a")!.content).toBe("a typed offline");
    expect(server.notes.get("b")!.content).toBe("b typed offline");
    expect(server.notes.get("c")!.content).toBe("c typed offline, more");
    expect(server.notes.get("d")!.deletedAt).toBeTruthy();
    // E: never overwritten. The web's text stays; the phone's is ONE conflicted copy.
    expect(server.notes.get("e")!.content).toBe("e changed on the web");
    const eCopies = server.live().filter((x) => x.title.startsWith("E (conflicted copy, "));
    expect(eCopies).toHaveLength(1);
    expect(eCopies[0].content).toBe("e typed on the phone");
    // F: deleted on the web while edited here: kept as "(recovered)".
    expect(server.notes.get("f")!.deletedAt).toBeTruthy();
    const recovered = server.live().filter((x) => x.title === "F (recovered)");
    expect(recovered).toHaveLength(1);
    expect(recovered[0].content).toBe("f typed on the phone");

    // Phone: same notes as the server, everything synced.
    expect(titles(engine.notes())).toEqual(titles(server.live()));
    expect(titles(engine.notes())).toEqual(["A", "B", "C", "E", eCopies[0].title, "F (recovered)"].sort());
    expect(store.getNote("e")!.content).toBe("e changed on the web");
    expect(store.outbox()).toEqual([]);
    expect(store.pendingDeletes()).toEqual([]);
    expect(engine.status()).toBe("synced");

    // Later syncs change nothing: D never comes back, no second copy.
    const before = server.notes.size;
    await engine.syncNow();
    await engine.syncNow();
    expect(server.notes.size).toBe(before);
    expect(engine.notes().some((x) => x.id === "d")).toBe(false);
  });

  it("the conflicted note open in the editor: the phone's text stays in it, the web's becomes the copy", async () => {
    const { server, store, engine } = phoneAndServer();
    await engine.refresh();
    server.online = false;
    engine.setNetwork(false);
    engine.foregroundNoteId = "e";
    engine.edit("e", "e typed on the phone");
    server.online = true;
    server.webEdit("e", "e changed on the web");
    await reconnect(server, engine);
    expect(server.notes.get("e")!.content).toBe("e typed on the phone");
    const copies = server.live().filter((x) => x.title.startsWith("E (conflicted copy, "));
    expect(copies.map((x) => x.content)).toEqual(["e changed on the web"]);
    expect(store.getNote("e")!.content).toBe("e typed on the phone");
    expect(engine.status()).toBe("synced");
  });

  it("a note purged on the web while edited here is recovered too", async () => {
    const { server, store, engine } = phoneAndServer();
    await engine.refresh();
    server.online = false;
    engine.setNetwork(false);
    engine.edit("a", "keep me");
    server.notes.delete("a");
    await reconnect(server, engine);
    expect(server.live().find((x) => x.title === "A (recovered)")!.content).toBe("keep me");
    expect(store.getNote("a")).toBeNull();
  });

  it("the copy is made once even if the answer to its create is lost", async () => {
    const { server, store, engine } = phoneAndServer();
    await engine.refresh();
    server.online = false;
    engine.setNetwork(false);
    engine.edit("e", "phone");
    server.online = true;
    server.webEdit("e", "web");
    // The copy's create reaches the server, but the answer never comes back.
    const api = server.api();
    const realCreate = api.notes.create;
    let dropAnswer = true;
    (api.notes as { create: typeof realCreate }).create = async (note) => {
      const r = await realCreate(note);
      if (dropAnswer) {
        dropAnswer = false;
        return { ok: false, status: 0, error: "Network request failed" } as never;
      }
      return r;
    };
    const e2 = new SyncEngine({ kind: "account", store, api, uuid, saveDelayMs: 0, fetchList: () => server.list() });
    await e2.syncNow();
    e2.wake();
    await e2.syncNow();
    // Sent twice (the first answer was lost), made once.
    expect(server.calls.filter((c) => c.startsWith("create ")).length).toBe(2);
    expect(server.live().filter((x) => x.title.startsWith("E (conflicted copy, "))).toHaveLength(1);
    expect(store.outbox()).toEqual([]);
    e2.stop();
    engine.stop();
  });

  it("repeated failures while connected show Sync problem; Retry now clears it once the server answers", async () => {
    const { server, store, engine } = phoneAndServer();
    await engine.refresh();
    const api = server.api();
    let failing = true;
    const realSave = api.notes.save;
    (api.notes as { save: typeof realSave }).save = async (id, body) =>
      failing ? ({ ok: false, status: 500, error: "boom" } as never) : realSave(id, body);
    let t = 0;
    const e2 = new SyncEngine({ kind: "account", store, api, uuid, saveDelayMs: 0, now: () => t, fetchList: () => server.list() });
    e2.edit("a", "x");
    for (let i = 0; i < 3; i++) {
      await e2.drain();
      t += 10 * 60_000; // past any backoff
    }
    expect(e2.status()).toBe("problem");
    expect(e2.syncState("a")).toBe("problem");
    expect(store.getNote("a")!.content).toBe("x"); // never dropped
    failing = false;
    await e2.syncNow();
    expect(e2.status()).toBe("synced");
    expect(server.notes.get("a")!.content).toBe("x");
    e2.stop();
    engine.stop();
  });
});
