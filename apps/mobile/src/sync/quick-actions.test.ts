// Round 6 (urgent): pin / unpin, move to notebook and rename change only
// their own field, locally and on the server, and never the body or title of
// anything else. Reproduces the bug: a Realtime echo of a field change
// arrives WITHOUT the body (Postgres leaves unchanged TOASTed columns out of
// UPDATE events) and at the same version, sometimes after a newer local
// change of the same field.
import { describe, expect, it, vi } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import type { ApiClient } from "@justnoted/api-client";
import { SpaceStore } from "./space-store";
import { SyncEngine } from "./engine";
import { memoryDb } from "./test-db";
import { isBlankingWithoutInput } from "../editor/recovery";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const LONG = "# Plan\n\n" + "A long paragraph of real text. ".repeat(200);
const note = (id: string, over: Partial<CombinedNote> = {}): CombinedNote => ({
  id, author: "u", title: id, content: LONG, isPinned: false, isPrivate: true, isCollapsed: false,
  order: 1, createdAt: 1, updatedAt: 1, source: "supabase", contentFormat: "markdown", version: 3, notebookId: null, ...over,
});
/** What Realtime delivers for a field-only UPDATE of a long note: no body, same version. */
const echo = (base: CombinedNote, over: Partial<CombinedNote>) => ({ ...base, ...over, content: "" });

function setup(serverList: () => CombinedNote[] = () => [note("a"), note("b", { content: "other note" })]) {
  const store = new SpaceStore(memoryDb(), "supabase", "u", uuid);
  const ok = { ok: true, status: 200, success: true };
  let online = true;
  const fields = vi.fn(async () => (online ? ok : { ok: false, status: 0, error: "Network request failed" }));
  const save = vi.fn(async () => ok);
  const api = { notes: { save, fields, create: vi.fn(async () => ok), trash: vi.fn(), restore: vi.fn(), purge: vi.fn(), listTrash: vi.fn() } } as unknown as ApiClient;
  const engine = new SyncEngine({ kind: "account", store, api, uuid, saveDelayMs: 0, fetchList: async () => ({ notes: serverList() }) });
  store.replaceNotes(serverList());
  return {
    store,
    engine,
    fields,
    save,
    setOnline: (v: boolean) => {
      online = v;
      engine.setNetwork(v);
    },
  };
}

const body = (s: SpaceStore, id = "a") => s.getNote(id)!.content;

describe("pin / unpin never touches the body", () => {
  for (const open of ["the note itself", "another note"] as const) {
    it(`online, repeatedly, with ${open} open, late body-less echoes included`, async () => {
      const { store, engine, fields, save } = setup();
      engine.foregroundNoteId = open === "the note itself" ? "a" : "b";
      for (let i = 0; i < 5; i++) {
        engine.setFields("a", { isPinned: true });
        await engine.drain();
        engine.setFields("a", { isPinned: false }); // unpin before the pin's echo arrives
        engine.applyRemote(echo(note("a"), { isPinned: true }), undefined, { partial: true }); // the pin's echo, late
        expect(store.getNote("a")!.isPinned).toBe(false); // the unpin sticks
        expect(body(store)).toBe(LONG);
        await engine.drain();
        engine.applyRemote(echo(note("a"), { isPinned: false }), undefined, { partial: true });
        expect(store.getNote("a")!.isPinned).toBe(false);
        expect(body(store)).toBe(LONG);
        expect(body(store, "b")).toBe("other note");
      }
      expect(save).not.toHaveBeenCalled();
      expect(store.outbox().filter((o) => o.kind === "save")).toEqual([]);
      expect(fields).toHaveBeenLastCalledWith("a", { isPinned: false });
    });
  }

  it("offline, repeatedly: queued, nothing counted as a failure, the last choice goes up", async () => {
    const { store, engine, fields, save, setOnline } = setup();
    setOnline(false);
    for (let i = 0; i < 6; i++) {
      engine.setFields("a", { isPinned: i % 2 === 0 });
      await engine.drain();
      expect(body(store)).toBe(LONG);
    }
    expect(store.getNote("a")!.isPinned).toBe(false);
    expect(store.outbox().every((o) => o.attempts === 0)).toBe(true);
    setOnline(true);
    await engine.drain();
    expect(fields).toHaveBeenLastCalledWith("a", { isPinned: false });
    expect(store.outbox()).toEqual([]);
    expect(save).not.toHaveBeenCalled();
    expect(body(store)).toBe(LONG);
  });

  it("an echo from the web (nothing queued here) still updates the pin, never the body", () => {
    const { store, engine } = setup();
    engine.applyRemote(echo(note("a"), { isPinned: true }), undefined, { partial: true });
    expect(store.getNote("a")).toMatchObject({ isPinned: true, content: LONG });
  });
});

describe("the other quick actions", () => {
  it("move to notebook and rename: only their field", async () => {
    const { store, engine, save } = setup();
    engine.setFields("a", { notebookId: "nb-1" });
    engine.setFields("a", { title: "Renamed" });
    engine.applyRemote(echo(note("a"), { notebookId: null, title: "a" }), undefined, { partial: true }); // stale echoes
    expect(store.getNote("a")).toMatchObject({ notebookId: "nb-1", title: "Renamed", content: LONG });
    await engine.drain();
    engine.applyRemote(echo(note("a"), { notebookId: "nb-1", title: "Renamed" }), undefined, { partial: true });
    expect(store.getNote("a")).toMatchObject({ notebookId: "nb-1", title: "Renamed", content: LONG });
    expect(save).not.toHaveBeenCalled();
  });
});

describe("Realtime rows without their body", () => {
  it("a newer version without the body is fetched whole, never stored as empty", async () => {
    const newer = note("a", { content: LONG + " edited on the web", version: 4 });
    let server = [note("a"), note("b", { content: "other note" })];
    const { store, engine } = setup(() => server);
    server = [newer, note("b", { content: "other note" })];
    const refresh = vi.spyOn(engine, "refresh");
    engine.applyRemote(echo(newer, {}), undefined, { partial: true });
    expect(body(store)).toBe(LONG); // untouched until the full row is here
    expect(refresh).toHaveBeenCalled();
    await refresh.mock.results[0].value;
    expect(body(store)).toBe(LONG + " edited on the web");
  });

  it("a full list at the same version never blanks a body this phone holds", () => {
    const { store } = setup();
    store.replaceNotes([note("a", { content: "" }), note("b", { content: "other note" })]);
    expect(body(store)).toBe(LONG);
  });

  it("a real clear-all from another device (newer version, body present) is taken", () => {
    const { store, engine } = setup();
    engine.applyRemote(note("a", { content: "", version: 4 }), undefined, { partial: false });
    expect(body(store)).toBe("");
  });
});

describe("the empty-body guard (editor)", () => {
  it("an empty body replaces real text only after input in this editor session", () => {
    expect(isBlankingWithoutInput("", LONG, false)).toBe(true);
    expect(isBlankingWithoutInput("  \n", LONG, false)).toBe(true);
    expect(isBlankingWithoutInput("", LONG, true)).toBe(false); // they deleted it all
    expect(isBlankingWithoutInput("", "", false)).toBe(false);
    expect(isBlankingWithoutInput("x", LONG, false)).toBe(false);
  });
});

describe("a server read that started before a change landed never undoes it (launch fetch)", () => {
  /** An engine whose next list read waits until we release it, returning the server as it was when the read STARTED. */
  function delayed(initial: CombinedNote[]) {
    const store = new SpaceStore(memoryDb(), "supabase", "u", uuid);
    const ok = { ok: true, status: 200, success: true };
    let server = initial.map((x) => ({ ...x }));
    const apiNotes = {
      fields: vi.fn(async (id: string, patch: Partial<CombinedNote>) => {
        server = server.map((x) => (x.id === id ? { ...x, ...patch } : x));
        return ok;
      }),
      create: vi.fn(async ({ note: c }: { note: CombinedNote }) => {
        server = [...server, { ...c }];
        return { ...ok, note: c };
      }),
      save: vi.fn(async () => ok),
      trash: vi.fn(),
      restore: vi.fn(),
      purge: vi.fn(),
      listTrash: vi.fn(),
    };
    let release: (() => void) | null = null;
    let clock = 1_000;
    const engine = new SyncEngine({
      kind: "account",
      store,
      now: () => (clock += 5), // time moves on between steps, as on a phone
      api: { notes: apiNotes } as unknown as ApiClient,
      uuid,
      saveDelayMs: 0,
      fetchList: async () => {
        const snapshot = server.map((x) => ({ ...x })); // what the read sees when it starts
        await new Promise<void>((r) => (release = r));
        return { notes: snapshot };
      },
    });
    store.replaceNotes(initial);
    return { store, engine, apiNotes, release: () => release?.(), server: () => server };
  }

  it("pin within the first second, the launch fetch arriving after: stays pinned", async () => {
    const t = delayed([note("a"), note("b", { content: "other note" })]);
    const launch = t.engine.refresh(); // the launch-time read, slow
    t.engine.setFields("a", { isPinned: true });
    await t.engine.drain(); // the pin lands on the server
    t.release(); // the stale list (unpinned) arrives
    await launch;
    expect(t.store.getNote("a")).toMatchObject({ isPinned: true, content: LONG });
    // A later read (started after the pin landed) agrees and clears the guard.
    const next = t.engine.refresh();
    t.release();
    await next;
    expect(t.store.getNote("a")!.isPinned).toBe(true);
  });

  it("unpin, rename, move to a notebook, private: each sticks through a stale read", async () => {
    const t = delayed([note("a", { isPinned: true }), note("b", { content: "other note" })]);
    const launch = t.engine.refresh();
    t.engine.setFields("a", { isPinned: false });
    t.engine.setFields("a", { title: "Renamed" });
    t.engine.setFields("a", { notebookId: "nb-1" });
    t.engine.setFields("b", { isPrivate: false });
    await t.engine.drain();
    t.release();
    await launch;
    expect(t.store.getNote("a")).toMatchObject({ isPinned: false, title: "Renamed", notebookId: "nb-1", content: LONG });
    expect(t.store.getNote("b")).toMatchObject({ isPrivate: false, content: "other note" });
  });

  it("the change still on its way (not landed yet) is also kept", async () => {
    const t = delayed([note("a")]);
    const launch = t.engine.refresh();
    t.engine.setFields("a", { isPinned: true }); // queued, not sent yet
    t.release();
    await launch;
    expect(t.store.getNote("a")!.isPinned).toBe(true);
  });

  it("a note created in that window isn't dropped by the stale list", async () => {
    const t = delayed([note("a")]);
    const launch = t.engine.refresh();
    t.engine.create(note("new1", { content: "fresh", version: 1 }));
    await t.engine.drain();
    t.release();
    await launch;
    expect(t.store.getNote("new1")).toMatchObject({ content: "fresh" });
  });

  it("a change made on the web AFTER the read is not blocked: the next read brings it", async () => {
    const t = delayed([note("a")]);
    t.engine.setFields("a", { isPinned: true });
    await t.engine.drain();
    const r = t.engine.refresh(); // started after the pin landed
    t.release();
    await r;
    expect(t.store.getNote("a")!.isPinned).toBe(true);
    // The web unpins; the next read shows it (nothing local holds it).
    t.server().forEach((x) => (x.isPinned = false));
    const r2 = t.engine.refresh();
    t.release();
    await r2;
    expect(t.store.getNote("a")!.isPinned).toBe(false);
  });
});
