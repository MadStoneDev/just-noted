// Release blocker from the 2026-12-16 audit, web side: moving an account note
// to Trash must never drop its queued create or latest text. Whatever was
// queued for the note when it was trashed replays first, so the server's Trash
// holds it; then the delete goes. Covered: an edited existing note, a note
// created offline, a reload between the delete and reconnecting, several notes
// deleted at once (the bulk bar's Delete), and the protections that stay
// (a write queued after the delete never replays onto the trashed note; an
// open editor's entry is never overtaken by the note's delete).
import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("@/app/actions/notes", () => ({
  noteOperation: vi.fn(async () => ({ success: true })),
  fetchNotesRevision: vi.fn(async () => ({ success: true, revision: 0 })),
}));
vi.mock("@/app/actions/supabaseActions", () => ({
  updateNote: vi.fn(async () => ({ success: true, version: 2 })),
  createNote: vi.fn(async () => ({ success: true })),
  updateNoteTitle: vi.fn(async () => ({ success: true })),
  updateNotePinStatus: vi.fn(async () => ({ success: true })),
  updateNotePrivacyStatus: vi.fn(async () => ({ success: true })),
  updateNoteCollapsedStatus: vi.fn(async () => ({ success: true })),
  deleteNote: vi.fn(async () => ({ success: true })),
  getCloudNoteOwners: vi.fn(async () => ({ success: true, owners: {} })),
}));

import type { CombinedNote } from "@/types/combined-notes";
import {
  enqueue,
  processQueue,
  clearQueue,
  getQueueSize,
  hasQueuedWrites,
  dropQueuedDeletes,
} from "./offline-queue";
import { setActiveSupabaseUser } from "./offline-queue-guard";
import {
  markPendingDelete,
  clearPendingDelete,
  pendingDeletes,
  loadPendingDeletes,
  __resetPendingDeletesForTests,
} from "./pending-deletes";
import { createNote, updateNote, updateNoteTitle, deleteNote } from "@/app/actions/supabaseActions";

const U = "acct-u";
const sent: string[] = [];
const server = new Map<string, { content: string; title: string; trashed: boolean }>();

const upd = (noteId: string, content: string, baseVersion = 1) =>
  enqueue({ type: "update", noteId, source: "supabase", userId: U, content, goal: 0, goalType: "", baseVersion });
const create = (noteId: string, content: string, title = noteId) =>
  enqueue({
    type: "create",
    noteId,
    source: "supabase",
    userId: U,
    note: { id: noteId, title, content, source: "supabase", version: 1, createdAt: 1, updatedAt: 1 } as unknown as CombinedNote,
  } as Parameters<typeof enqueue>[0]);

/** What deleteNote (use-notes-operations) does for an account note with queued writes, offline. */
async function moveToTrash(noteId: string) {
  await enqueue({ type: "delete", noteId, source: "supabase", userId: U });
  await markPendingDelete({ id: noteId, source: "supabase", account: U, at: Date.now() });
}

async function online() {
  vi.stubGlobal("navigator", { onLine: true });
  await processQueue({ now: true });
}

beforeEach(async () => {
  vi.stubGlobal("navigator", { onLine: false });
  for (const e of pendingDeletes()) await clearPendingDelete(e.id);
  __resetPendingDeletesForTests();
  await loadPendingDeletes();
  for (const e of pendingDeletes()) await clearPendingDelete(e.id);
  await clearQueue();
  setActiveSupabaseUser(U);
  sent.length = 0;
  server.clear();
  server.set("a", { content: "a server text", title: "A", trashed: false });
  server.set("b", { content: "b server text", title: "B", trashed: false });
  vi.mocked(createNote).mockReset().mockImplementation(async (n: Partial<CombinedNote>) => {
    sent.push(`create ${n.id}`);
    server.set(n.id!, { content: n.content ?? "", title: n.title ?? "", trashed: false });
    return { success: true } as never;
  });
  vi.mocked(updateNote).mockReset().mockImplementation(async (id: string, content: string) => {
    sent.push(`update ${id}`);
    const cur = server.get(id)!;
    server.set(id, { ...cur, content });
    return { success: true, version: 2 } as never;
  });
  vi.mocked(updateNoteTitle).mockReset().mockImplementation(async (id: string, title: string) => {
    sent.push(`title ${id}`);
    server.set(id, { ...server.get(id)!, title });
    return { success: true } as never;
  });
  vi.mocked(deleteNote).mockReset().mockImplementation(async (id: string) => {
    sent.push(`delete ${id}`);
    const cur = server.get(id);
    if (!cur) return { success: false, error: "Note not found" } as never;
    server.set(id, { ...cur, trashed: true });
    return { success: true } as never;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web queue: move to Trash keeps the latest content (audit 2026-12-16)", () => {
  it("an existing note edited offline, then trashed: the edit lands before the delete", async () => {
    await upd("a", "a typed offline");
    expect(await hasQueuedWrites("a")).toBe(true);
    await moveToTrash("a");
    await online();

    expect(sent).toEqual(["update a", "delete a"]);
    expect(server.get("a")).toEqual({ content: "a typed offline", title: "A", trashed: true });
    expect(await getQueueSize()).toBe(0);
  });

  it("a note created offline, then trashed: it reaches the server's Trash with its latest text", async () => {
    await create("n1", "first draft", "Made offline");
    await upd("n1", "second draft"); // folds into the create
    await moveToTrash("n1");
    await online();

    expect(sent).toEqual(["create n1", "delete n1"]);
    expect(server.get("n1")).toEqual({ content: "second draft", title: "Made offline", trashed: true });
    expect(await getQueueSize()).toBe(0);
  });

  it("survives a reload between the delete and reconnecting", async () => {
    await upd("a", "a typed offline");
    await moveToTrash("a");
    await create("n1", "new text");
    await moveToTrash("n1");

    __resetPendingDeletesForTests(); // the reload: in-memory state gone, IndexedDB kept
    await loadPendingDeletes();
    await online();

    expect(server.get("a")).toEqual({ content: "a typed offline", title: "A", trashed: true });
    expect(server.get("n1")).toMatchObject({ content: "new text", trashed: true });
    expect(await getQueueSize()).toBe(0);
  });

  it("bulk delete (edited, renamed and new notes), reload, reconnect: every note's latest text is in Trash", async () => {
    await upd("a", "a typed offline");
    await upd("b", "b typed offline");
    await enqueue({ type: "updateTitle", noteId: "b", source: "supabase", userId: U, title: "B renamed" });
    await create("n1", "n1 text");
    await create("n2", "n2 text");
    await upd("n2", "n2 text, more");
    // The bulk bar's Delete: one deleteNote per selected note (note-wrapper.tsx).
    for (const id of ["a", "b", "n1", "n2"]) await moveToTrash(id);

    __resetPendingDeletesForTests();
    await loadPendingDeletes();
    await online();

    expect(server.get("a")).toEqual({ content: "a typed offline", title: "A", trashed: true });
    expect(server.get("b")).toEqual({ content: "b typed offline", title: "B renamed", trashed: true });
    expect(server.get("n1")).toMatchObject({ content: "n1 text", trashed: true });
    expect(server.get("n2")).toMatchObject({ content: "n2 text, more", trashed: true });
    expect(await getQueueSize()).toBe(0);
  });

  it("a delete that fails stays queued behind nothing lost: the edit landed, the delete retries", async () => {
    await upd("a", "a typed offline");
    await moveToTrash("a");
    vi.mocked(deleteNote).mockImplementationOnce(async () => {
      throw new Error("network");
    });
    await online();
    expect(server.get("a")).toMatchObject({ content: "a typed offline", trashed: false });
    expect(await getQueueSize()).toBe(1);
    await processQueue({ now: true });
    expect(server.get("a")).toMatchObject({ content: "a typed offline", trashed: true });
  });

  it("Undo of a queued delete drops only the delete: the offline create and text still sync", async () => {
    await create("n1", "kept text");
    await moveToTrash("n1");
    await dropQueuedDeletes("n1");
    await clearPendingDelete("n1");
    await online();
    expect(sent).toEqual(["create n1"]);
    expect(server.get("n1")).toMatchObject({ content: "kept text", trashed: false });
  });

  it("still never replays a write queued after the delete onto the trashed note", async () => {
    await moveToTrash("a");
    // Another tab, not yet aware of the delete, queues an edit after it.
    __resetPendingDeletesForTests();
    await upd("a", "late edit");
    await loadPendingDeletes();
    await online();
    expect(sent).toEqual(["delete a"]);
    expect(server.get("a")).toEqual({ content: "a server text", title: "A", trashed: true });
  });

  it("an open editor's queued text is never overtaken by its note's delete", async () => {
    const { acquireNoteOwnership } = await import("./note-ownership");
    const release = acquireNoteOwnership("a", () => {});
    await upd("a", "a typed offline");
    await moveToTrash("a");
    await online();
    expect(sent).toEqual([]);

    let done!: () => void;
    const released = new Promise<void>((r) => (done = r));
    release(async () => done());
    await released;
    await new Promise((r) => setTimeout(r, 0));
    await processQueue({ now: true });
    expect(sent).toEqual(["update a", "delete a"]);
    expect(server.get("a")).toMatchObject({ content: "a typed offline", trashed: true });
  });
});
