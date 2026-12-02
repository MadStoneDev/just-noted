import { describe, expect, it } from "vitest";
import { CollabHost, type CollabApi } from "./collab-host";
import { forget, latestDocState, pendingNotes, pendingStates, recordLocalState, type MetaStore } from "./collab-store";

function memStore(): MetaStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getMeta: (k) => data.get(k) ?? null,
    setMeta: (k, v) => (v === null ? data.delete(k) : data.set(k, v), undefined),
  };
}

function fakeApi(over: Partial<{ online: boolean; status: number; server: string | null; merged: string }> = {}) {
  const calls: { kind: string; target: unknown; state?: string }[] = [];
  const st = { online: true, status: 200, server: null as string | null, merged: "MERGED", ...over };
  const api: CollabApi = {
    load: async (target) => {
      calls.push({ kind: "load", target });
      if (!st.online) return { ok: false, status: 0, error: "Network request failed" };
      if (st.status !== 200) return { ok: false, status: st.status, error: "forbidden" };
      return { ok: true, status: 200, state: st.server };
    },
    save: async (target, state) => {
      calls.push({ kind: "save", target, state });
      if (!st.online) return { ok: false, status: 0, error: "Network request failed" };
      if (st.status !== 200) return { ok: false, status: st.status, error: "forbidden" };
      return { ok: true, status: 200, state: st.merged };
    },
  };
  return { api, calls, st };
}

const N = "11111111-1111-4111-8111-111111111111";

describe("collab host", () => {
  it("online load: the server's doc (remembered) and this phone's unsynced state", async () => {
    const store = memStore();
    recordLocalState(store, N, { noteId: N }, "LOCAL");
    const { api } = fakeApi({ server: "SERVER" });
    const host = new CollabHost(store, api);
    expect(await host.load(N, { noteId: N })).toEqual({ ok: true, state: "SERVER", localStates: ["LOCAL"] });
    // Offline next time: the remembered doc.
    const offline = new CollabHost(store, fakeApi({ online: false }).api);
    expect(await offline.load(N, { noteId: N })).toEqual({ ok: true, state: "SERVER", localStates: ["LOCAL"] });
  });

  it("a note with no doc yet loads as null (seed), never a failure", async () => {
    const host = new CollabHost(memStore(), fakeApi({ server: null }).api);
    expect(await host.load(N, { noteId: N })).toEqual({ ok: true, state: null, localStates: [] });
  });

  it("offline with nothing on the phone, or refused: unavailable, never 'no doc yet'", async () => {
    expect(await new CollabHost(memStore(), fakeApi({ online: false }).api).load(N, { noteId: N })).toEqual({ ok: false });
    const store = memStore();
    recordLocalState(store, N, { shortcode: "abc123XY" }, "LOCAL");
    expect(await new CollabHost(store, fakeApi({ status: 403 }).api).load(N, { shortcode: "abc123XY" })).toEqual({ ok: false });
  });

  it("save: kept first, merged answer back, no longer pending", async () => {
    const store = memStore();
    const { api, calls } = fakeApi();
    const host = new CollabHost(store, api);
    expect(await host.save(N, { noteId: N }, "S1")).toBe("MERGED");
    expect(calls.at(-1)).toEqual({ kind: "save", target: { noteId: N }, state: "S1" });
    expect(latestDocState(store, N)).toBe("S1");
    expect(pendingNotes(store)).toEqual([]);
  });

  it("offline saves stay pending (newest state only) and go up on flushPending", async () => {
    const store = memStore();
    const f = fakeApi({ online: false });
    const host = new CollabHost(store, f.api);
    expect(await host.save(N, { shortcode: "abc123XY" }, "S1")).toBeNull();
    expect(await host.save(N, { shortcode: "abc123XY" }, "S2")).toBeNull();
    expect(pendingStates(store, N)).toEqual(["S2"]);
    f.st.online = true;
    expect(await host.flushPending()).toBe(1);
    expect(f.calls.at(-1)).toEqual({ kind: "save", target: { shortcode: "abc123XY" }, state: "S2" });
    expect(pendingNotes(store)).toEqual([]);
  });

  it("a newer state saved while an older one was in flight stays pending", async () => {
    const store = memStore();
    const host = new CollabHost(store, fakeApi().api);
    recordLocalState(store, N, { noteId: N }, "S1");
    const p = host.flushPending();
    recordLocalState(store, N, { noteId: N }, "S2");
    await p;
    expect(pendingStates(store, N)).toEqual(["S2"]);
  });

  it("a refused pending state is dropped; forget clears the note", async () => {
    const store = memStore();
    recordLocalState(store, N, { noteId: N }, "S1");
    expect(await new CollabHost(store, fakeApi({ status: 403 }).api).flushPending()).toBe(0);
    expect(pendingNotes(store)).toEqual([]);
    recordLocalState(store, N, { noteId: N }, "S2");
    forget(store, N);
    expect(latestDocState(store, N)).toBeNull();
    expect(pendingNotes(store)).toEqual([]);
  });
});
