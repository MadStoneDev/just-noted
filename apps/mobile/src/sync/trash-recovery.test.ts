// Release blocker from the 2026-12-16 audit: moving an account note to Trash
// while offline must never drop its queued create or latest edit. Whatever the
// phone held when the note was trashed is what the server's Trash holds once
// the phone reconnects, and what Restore brings back. Covered: an edited
// existing note, a note created offline, an app restart between going offline
// and reconnecting, and bulk delete (the Notes panel's Delete: one remove per
// selected note).
import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { SpaceStore, type SqlDb } from "./space-store";
import { SyncEngine } from "./engine";
import { FakeServer } from "./fake-server";
import { memoryDb } from "./test-db";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const ACCT = "22222222-2222-4222-8222-222222222222";
const note = (id: string, over: Partial<CombinedNote> = {}): CombinedNote => ({
  id, author: ACCT, title: id.toUpperCase(), content: `${id} server text`, isPinned: false, isPrivate: true, isCollapsed: false,
  order: 1, createdAt: 1, updatedAt: 1, source: "supabase", contentFormat: "markdown", version: 1, ...over,
});

/** The phone: an account space over `db` (the same db again after a restart). */
function phone(server: FakeServer, db: SqlDb) {
  const store = new SpaceStore(db, "supabase", ACCT, uuid);
  const engine = new SyncEngine({ kind: "account", store, api: server.api(), uuid, saveDelayMs: 0, fetchList: () => server.list() });
  return { store, engine };
}

async function goOffline(server: FakeServer, engine: SyncEngine) {
  server.online = false;
  engine.setNetwork(false);
}

async function reconnect(server: FakeServer, engine: SyncEngine) {
  server.online = true;
  engine.setNetwork(true);
  await engine.syncNow();
  for (let i = 0; i < 5 && engine.status() !== "synced"; i++) await engine.drain();
  await engine.refresh();
}

/** What the Trash screen shows for `id`, from the server. */
async function trashed(engine: SyncEngine, id: string) {
  const t = await engine.trash();
  return t?.notes.find((x) => x.id === id) ?? null;
}

/** Restore from the Trash screen, then sync: the note's text as the phone shows it. */
async function restoreFromTrash(engine: SyncEngine, store: SpaceStore, id: string) {
  const t = await trashed(engine, id);
  expect(t, `${id} is in the server's Trash`).toBeTruthy();
  engine.restore(t!);
  await engine.drain();
  await engine.refresh();
  return store.getNote(id);
}

describe("offline: move to Trash keeps the latest content (audit 2026-12-16)", () => {
  it("an existing note edited offline, then trashed: Trash and Restore have the offline edit", async () => {
    const server = new FakeServer(ACCT);
    server.seed(note("a"));
    const { store, engine } = phone(server, memoryDb());
    await engine.refresh();

    await goOffline(server, engine);
    engine.edit("a", "a typed offline");
    engine.remove("a");
    await engine.drain();
    expect(engine.status()).toBe("waiting");

    await reconnect(server, engine);
    expect(engine.status()).toBe("synced");
    expect(server.notes.get("a")!.deletedAt).toBeTruthy();
    expect(server.notes.get("a")!.content).toBe("a typed offline");
    expect((await trashed(engine, "a"))!.content).toBe("a typed offline");

    const restored = await restoreFromTrash(engine, store, "a");
    expect(restored?.content).toBe("a typed offline");
    expect(restored?.deletedAt ?? null).toBeNull();
    expect(server.notes.get("a")!.content).toBe("a typed offline");
  });

  it("a note created offline, then trashed: it reaches the server's Trash with its text", async () => {
    const server = new FakeServer(ACCT);
    const { store, engine } = phone(server, memoryDb());
    await engine.refresh();

    await goOffline(server, engine);
    engine.create(note("new1", { title: "Made offline", content: "first draft", version: undefined }));
    engine.edit("new1", "second draft, typed offline");
    engine.remove("new1");
    await engine.drain();

    await reconnect(server, engine);
    expect(engine.status()).toBe("synced");
    const t = await trashed(engine, "new1");
    expect(t?.content).toBe("second draft, typed offline");
    expect(t?.title).toBe("Made offline");

    const restored = await restoreFromTrash(engine, store, "new1");
    expect(restored?.content).toBe("second draft, typed offline");
  });

  it("survives an app restart between going offline and reconnecting", async () => {
    const server = new FakeServer(ACCT);
    server.seed(note("a"));
    const db = memoryDb();
    const first = phone(server, db);
    await first.engine.refresh();

    await goOffline(server, first.engine);
    first.engine.edit("a", "a typed offline");
    first.engine.remove("a");
    first.engine.create(note("new1", { title: "Made offline", content: "new text", version: undefined }));
    first.engine.remove("new1");
    await first.engine.drain();
    first.engine.stop();

    // The app is killed and started again, still offline, then the connection comes back.
    const second = phone(server, db);
    second.engine.setNetwork(false);
    expect(second.engine.status()).toBe("waiting");
    expect(second.engine.notes().filter((x) => !x.deletedAt)).toEqual([]);
    await reconnect(server, second.engine);

    expect(second.engine.status()).toBe("synced");
    expect((await trashed(second.engine, "a"))?.content).toBe("a typed offline");
    expect((await trashed(second.engine, "new1"))?.content).toBe("new text");
    expect((await restoreFromTrash(second.engine, second.store, "a"))?.content).toBe("a typed offline");
    expect((await restoreFromTrash(second.engine, second.store, "new1"))?.content).toBe("new text");
  });

  it("bulk delete offline (edited and new notes), restart, reconnect: every note's latest text is in Trash", async () => {
    const server = new FakeServer(ACCT);
    for (const id of ["a", "b", "c"]) server.seed(note(id));
    const db = memoryDb();
    const first = phone(server, db);
    await first.engine.refresh();

    await goOffline(server, first.engine);
    first.engine.edit("a", "a typed offline");
    first.engine.edit("b", "b typed offline");
    first.engine.setFields("b", { title: "B renamed offline" });
    first.engine.create(note("n1", { title: "New one", content: "n1 text", version: undefined }));
    first.engine.create(note("n2", { title: "New two", content: "n2 text", version: undefined }));
    first.engine.edit("n2", "n2 text, more");
    // The bulk bar's Delete: one remove per selected note (bulk-actions.tsx).
    for (const id of ["a", "b", "c", "n1", "n2"]) first.engine.remove(id);
    await first.engine.drain();
    first.engine.stop();

    const second = phone(server, db);
    await reconnect(server, second.engine);
    expect(second.engine.status()).toBe("synced");

    const want: Record<string, { content: string; title?: string }> = {
      a: { content: "a typed offline" },
      b: { content: "b typed offline", title: "B renamed offline" },
      c: { content: "c server text" },
      n1: { content: "n1 text", title: "New one" },
      n2: { content: "n2 text, more", title: "New two" },
    };
    const t = await second.engine.trash();
    for (const [id, w] of Object.entries(want)) {
      const row = t!.notes.find((x) => x.id === id);
      expect(row, `${id} in Trash`).toBeTruthy();
      expect(row!.content).toBe(w.content);
      if (w.title) expect(row!.title).toBe(w.title);
    }
    expect(server.live()).toEqual([]);
    expect(second.engine.notes().filter((x) => !x.deletedAt)).toEqual([]);
  });

  it("the web changed or trashed the same notes meanwhile: the phone's text still reaches Trash, as a copy", async () => {
    const server = new FakeServer(ACCT);
    for (const id of ["a", "b"]) server.seed(note(id));
    const { engine } = phone(server, memoryDb());
    await engine.refresh();

    await goOffline(server, engine);
    engine.edit("a", "a typed on the phone");
    engine.edit("b", "b typed on the phone");
    engine.remove("a");
    engine.remove("b");
    await engine.drain();
    server.online = true;
    server.webEdit("a", "a changed on the web");
    server.webTrash("b");
    server.online = false;

    await reconnect(server, engine);
    expect(engine.status()).toBe("synced");
    const t = (await engine.trash())!.notes;
    const contents = t.map((x) => x.content).sort();
    expect(contents).toContain("a typed on the phone");
    expect(contents).toContain("b typed on the phone");
    expect(server.notes.get("a")!.deletedAt).toBeTruthy();
    expect(server.live()).toEqual([]);
    expect(engine.notes().filter((x) => !x.deletedAt)).toEqual([]);
  });
});
