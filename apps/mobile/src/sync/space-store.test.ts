import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { SpaceStore, backoffMs } from "./space-store";
import { memoryDb } from "./test-db";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const store = () => new SpaceStore(memoryDb(), "supabase", "acct-1", uuid);

const note = (id: string, over: Partial<CombinedNote> = {}): CombinedNote => ({
  id,
  author: "acct-1",
  title: id,
  content: "",
  isPinned: false,
  isPrivate: true,
  isCollapsed: false,
  order: 1,
  createdAt: 1,
  updatedAt: 1,
  source: "supabase",
  contentFormat: "markdown",
  version: 1,
  ...over,
});

describe("SpaceStore", () => {
  it("writes an edit to disk at once and queues one collapsed save", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "v1", version: 3 })]);
    expect(s.writeEdit("a", "v1 x", 100)).toBe(true);
    expect(s.writeEdit("a", "v1 xy", 200)).toBe(true);
    const a = s.getNote("a")!;
    expect(a.content).toBe("v1 xy");
    expect(a.localEdit).toBe(200);
    const ops = s.outbox();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: "save", baseVersion: 3, payload: { content: "v1 xy" } });
    // The conflicted-copy id is fixed at enqueue: retries make at most one copy.
    expect(ops[0].copy?.id).toMatch(/^0{8}-/);
  });

  it("a save that lands while the user kept typing stays queued, rebased", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "one", version: 1 })]);
    s.writeEdit("a", "one two", 10);
    const [op] = s.outbox();
    s.writeEdit("a", "one two three", 20);
    s.saveLanded(op.seq, "one two", 2);
    const [left] = s.outbox();
    expect(left).toMatchObject({ seq: op.seq, baseVersion: 2, payload: { content: "one two three" } });
    expect(s.getNote("a")).toMatchObject({ version: 2, content: "one two three" });
    expect(s.getNote("a")!.localEdit).toBeTruthy();
  });

  it("a list read before our latest save landed doesn't put the older text back", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "- [ ] milk", version: 1 })]);
    // Tick (lands as v2), untick (lands as v3): the note is synced at v3.
    s.writeEdit("a", "- [x] milk", 10);
    s.saveLanded(s.outbox()[0].seq, "- [x] milk", 2);
    s.writeEdit("a", "- [ ] milk", 20);
    s.saveLanded(s.outbox()[0].seq, "- [ ] milk", 3);
    expect(s.outbox()).toHaveLength(0);
    // A refresh that started at v2 answers now.
    s.replaceNotes([note("a", { content: "- [x] milk", version: 2 })]);
    expect(s.getNote("a")).toMatchObject({ content: "- [ ] milk", version: 3 });
    // A newer list is taken as usual.
    s.replaceNotes([note("a", { content: "- [ ] milk, eggs", version: 4 })]);
    expect(s.getNote("a")).toMatchObject({ content: "- [ ] milk, eggs", version: 4 });
  });

  it("realtime: an echo older than what we have is ignored; our pending text survives a newer one", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "- [ ] milk", version: 1 })]);
    s.writeEdit("a", "- [x] milk", 10);
    const [op] = s.outbox();
    // Untick while the tick's save is out; then it lands, then its echo comes.
    s.writeEdit("a", "- [ ] milk", 20);
    s.saveLanded(op.seq, "- [x] milk", 2);
    expect(s.applyServerNote(note("a", { content: "- [x] milk", version: 2 }))).not.toBe("replaced");
    expect(s.getNote("a")!.content).toBe("- [ ] milk");
    // The untick's save lands; a late echo of the tick changes nothing.
    s.saveLanded(s.outbox()[0].seq, "- [ ] milk", 3);
    expect(s.applyServerNote(note("a", { content: "- [x] milk", version: 2 }))).not.toBe("replaced");
    expect(s.getNote("a")).toMatchObject({ content: "- [ ] milk", version: 3 });
  });

  it("a save that lands with the current text clears the queue and the mark", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "one" })]);
    s.writeEdit("a", "one!", 10);
    const [op] = s.outbox();
    s.saveLanded(op.seq, "one!", 2);
    expect(s.outbox()).toEqual([]);
    expect(s.getNote("a")).toMatchObject({ version: 2, content: "one!" });
    expect(s.getNote("a")!.localEdit).toBeUndefined();
  });

  it("edits and the title of a note still waiting for its create go into the create (shared rules)", () => {
    const s = store();
    s.createNote(note("new", { content: "" }), 5);
    s.writeEdit("new", "hello", 6);
    s.setFields("new", { title: "Hi", isPinned: true }, 7);
    const ops = s.outbox();
    // As on the web: a create takes the text and the title; a pin follows it.
    expect(ops.map((o) => o.kind)).toEqual(["create", "fields"]);
    expect(ops[0]).toMatchObject({ kind: "create", payload: { content: "hello", title: "Hi" } });
    expect(ops[1].payload).toEqual({ isPinned: true });
    expect(s.getNote("new")).toMatchObject({ title: "Hi", isPinned: true, content: "hello" });
  });

  it("deleting a note whose create isn't confirmed: the create (with its latest text) goes first, then the delete", () => {
    const s = store();
    s.createNote(note("new"), 5);
    s.writeEdit("new", "x", 6);
    s.deleteNote("new", 7);
    expect(s.outbox().map((o) => o.kind)).toEqual(["create", "delete"]);
    expect(s.outbox()[0].payload.content).toBe("x");
    expect(s.isPendingDelete("new")).toBe(true);
    expect(s.getNote("new")!.deletedAt).toBe(7);
  });

  it("fields: one op per field, a newer value replaces the queued one in place", () => {
    const s = store();
    s.replaceNotes([note("a")]);
    s.setFields("a", { title: "One" }, 1);
    s.setFields("a", { isPinned: true }, 2);
    s.setFields("a", { title: "Two" }, 3);
    const ops = s.outbox();
    expect(ops.map((o) => o.payload)).toEqual([{ title: "Two" }, { isPinned: true }]);
  });

  it("a second delete of the same note isn't queued twice; restore drops the queued delete", () => {
    const s = store();
    s.replaceNotes([note("a")]);
    s.deleteNote("a", 1);
    s.deleteNote("a", 2);
    expect(s.outbox().map((o) => o.kind)).toEqual(["delete"]);
    s.restoreNote(note("a"), 3);
    expect(s.outbox().map((o) => o.kind)).toEqual(["restore"]);
    expect(s.isPendingDelete("a")).toBe(false);
  });

  it("uses the web's backoff and Sync problem threshold", () => {
    const s = store();
    s.replaceNotes([note("a")]);
    s.writeEdit("a", "1", 1);
    const [op] = s.outbox();
    expect(s.status()).toBe("waiting");
    for (let i = 0; i < 3; i++) s.retryOpLater(op.seq, "boom", 10);
    expect(s.syncProblems().has("a")).toBe(true);
    expect(s.status()).toBe("problem");
  });

  it("deleting a synced note hides it, keeps its queued writes ahead of the delete and blocks new ones", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "x" })]);
    s.writeEdit("a", "xy", 10);
    s.deleteNote("a", 11);
    expect(s.outbox().map((o) => o.kind)).toEqual(["save", "delete"]);
    expect(s.outbox()[0].payload.content).toBe("xy");
    expect(s.isPendingDelete("a")).toBe(true);
    expect(s.getNote("a")!.deletedAt).toBe(11);
    expect(s.writeEdit("a", "late flush", 12)).toBe(false);
    expect(s.outbox().map((o) => o.kind)).toEqual(["save", "delete"]);
  });

  it("a pending delete whose writes are still queued is not settled by a server list (the note stays on disk)", () => {
    const s = store();
    s.createNote(note("new", { content: "only copy" }), 5);
    s.deleteNote("new", 6);
    s.clearPendingDeletes(["new"]);
    expect(s.isPendingDelete("new")).toBe(true);
    expect(s.getNote("new")!.content).toBe("only copy");
  });

  it("a server list never drops or overwrites unsynced text, and removes notes gone elsewhere", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "server a" }), note("b", { content: "b" }), note("c")]);
    s.writeEdit("a", "typed offline", 10);
    s.createNote(note("local-only"), 11);
    s.replaceNotes([note("a", { content: "server a", version: 1, title: "renamed on web" }), note("b", { content: "b2", version: 2 })]);
    const byId = Object.fromEntries(s.allNotes().map((x) => [x.id, x]));
    expect(byId.a).toMatchObject({ content: "typed offline", title: "renamed on web" });
    expect(byId.b).toMatchObject({ content: "b2", version: 2 });
    expect(byId["local-only"]).toBeTruthy();
    expect(byId.c).toBeUndefined();
  });

  it("only the first op per note is due; later ops wait for it", () => {
    const s = store();
    s.replaceNotes([note("a"), note("b")]);
    s.writeEdit("a", "1", 1);
    s.setFields("a", { isPinned: true }, 2);
    s.writeEdit("b", "2", 3);
    expect(s.dueOps(10).map((o) => [o.noteId, o.kind])).toEqual([
      ["a", "save"],
      ["b", "save"],
    ]);
  });

  it("backs off failed ops and can wake them", () => {
    const s = store();
    s.replaceNotes([note("a")]);
    s.writeEdit("a", "1", 1);
    const [op] = s.outbox();
    s.retryOpLater(op.seq, "offline", 1000);
    expect(s.dueOps(1000)).toEqual([]);
    expect(s.dueOps(1000 + backoffMs(1))).toHaveLength(1);
    s.wakeOutbox();
    expect(s.dueOps(0)).toHaveLength(1);
  });

  it("confirmed deletes are cleared and their tombstones removed", () => {
    const s = store();
    s.replaceNotes([note("a")]);
    s.deleteNote("a", 5);
    s.clearPendingDeletes(["a"]);
    expect(s.isPendingDelete("a")).toBe(false);
    expect(s.getNote("a")).toBeNull();
  });

  it("realtime: a newer server copy replaces a clean note, never unsynced text", () => {
    const s = store();
    s.replaceNotes([note("a", { content: "x", version: 1 }), note("b", { content: "y", version: 1 })]);
    s.writeEdit("b", "typing", 3);
    expect(s.applyServerNote(note("a", { content: "from web", version: 2 }))).toBe("replaced");
    expect(s.applyServerNote(note("b", { content: "from web", version: 2 }))).not.toBe("replaced");
    expect(s.getNote("a")!.content).toBe("from web");
    expect(s.getNote("b")!.content).toBe("typing");
    // An older copy (a late event) never goes back in time.
    expect(s.applyServerNote(note("a", { content: "old", version: 1 }))).not.toBe("replaced");
  });
});
