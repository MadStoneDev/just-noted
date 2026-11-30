import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import type { ApiClient } from "@justnoted/api-client";
import { SpaceStore } from "./space-store";
import { SyncEngine } from "./engine";
import { moveLocalNotesToAccount } from "./move-local";
import { memoryDb } from "./test-db";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const note = (id: string, over: Partial<CombinedNote> = {}): CombinedNote => ({
  id, author: "", title: id, content: "", isPinned: false, isPrivate: true, isCollapsed: false,
  order: 0, createdAt: 5, updatedAt: 6, source: "redis", contentFormat: "markdown", version: 1, ...over,
});

function engines() {
  // The account's server is unreachable: everything must still work, queued.
  const offline = { notes: { create: async () => ({ ok: false, status: 0, error: "offline" }) } } as unknown as ApiClient;
  const local = new SyncEngine({ kind: "local", store: new SpaceStore(memoryDb(), "redis", null, uuid, true), api: offline, uuid, fetchList: async () => null });
  const account = new SyncEngine({ kind: "account", store: new SpaceStore(memoryDb(), "supabase", "acct", uuid), api: offline, uuid, fetchList: async () => null });
  return { local, account };
}

describe("moving local notes into the account", () => {
  it("same ids, same text, queued as creates, gone from the phone-only list; works offline", async () => {
    const { local, account } = engines();
    local.create(note("a", { content: "first", title: "A", isPinned: true }));
    local.create(note("b", { content: "second" }));
    expect(moveLocalNotesToAccount(local, account, "acct", ["a", "b"])).toBe(2);
    expect(local.store.allNotes()).toEqual([]);
    expect(account.store.getNote("a")).toMatchObject({ content: "first", title: "A", isPinned: true, source: "supabase", author: "acct" });
    expect(account.store.outbox().map((o) => [o.kind, o.noteId])).toEqual([["create", "a"], ["create", "b"]]);
    await account.drain(); // offline: stays queued
    expect(account.store.outbox()).toHaveLength(2);
    expect(account.syncState("a")).toBe("pending");
  });

  it("is safe to repeat: a note already in the account isn't duplicated", () => {
    const { local, account } = engines();
    local.create(note("a", { content: "x" }));
    moveLocalNotesToAccount(local, account, "acct", ["a"]);
    local.create(note("a", { content: "x" })); // e.g. a stale copy
    expect(moveLocalNotesToAccount(local, account, "acct", ["a"])).toBe(1);
    expect(account.store.outbox()).toHaveLength(1);
    expect(local.store.allNotes()).toEqual([]);
  });

  it("ignores ids that aren't local notes", () => {
    const { local, account } = engines();
    expect(moveLocalNotesToAccount(local, account, "acct", ["nope"])).toBe(0);
  });
});
