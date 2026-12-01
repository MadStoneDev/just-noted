// The editor's WebView is killed by the OS mid-session: the note comes back
// from the phone's copy with everything the editor had handed over, and
// reloading it is not an edit.
import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { SpaceStore } from "../sync/space-store";
import { SyncEngine } from "../sync/engine";
import { FakeServer } from "../sync/fake-server";
import { memoryDb } from "../sync/test-db";
import { EditorSession } from "./editor-session";
import { applyEditorChange, noteAfterRendererGone } from "./recovery";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const ACCT = "11111111-1111-4111-8111-111111111111";
const note = (over: Partial<CombinedNote> = {}): CombinedNote => ({
  id: "n", author: ACCT, title: "Draft", content: "hello", isPinned: false, isPrivate: true, isCollapsed: false,
  order: 1, createdAt: 1, updatedAt: 1, source: "supabase", contentFormat: "markdown", version: 1, ...over,
});

function setup() {
  const server = new FakeServer(ACCT);
  server.seed(note());
  const store = new SpaceStore(memoryDb(), "supabase", ACCT, uuid);
  const engine = new SyncEngine({ kind: "account", store, api: server.api(), uuid, saveDelayMs: 0, fetchList: () => server.list() });
  let t = 0;
  const open = (n: CombinedNote) => {
    const s = new EditorSession(n.id, n.content ?? "", () => (t += 5000));
    s.loaded();
    return s;
  };
  return { server, store, engine, open };
}

describe("editor WebView killed by the OS", () => {
  it("offline: the text typed before the crash is reloaded from SQLite, and reloading saves nothing", async () => {
    const { server, store, engine, open } = setup();
    await engine.refresh();
    server.online = false;
    engine.setNetwork(false);
    let loaded: CombinedNote | null = store.getNote("n");
    let session: EditorSession | null = open(loaded!);
    const edit = (x: CombinedNote, md: string) => engine.edit(x.id, md);

    session.inputSeen();
    loaded = applyEditorChange(session, loaded, "n", "hello, a long paragraph", edit) ?? loaded;
    loaded = applyEditorChange(session, loaded, "n", "hello, a long paragraph typed offline", edit) ?? loaded;

    // The renderer dies: the editor's state is gone.
    session = null;
    loaded = null;
    expect(applyEditorChange(session, loaded, "n", "lost in flight", edit)).toBeNull();

    // New WebView, ready: the note is read from the phone's copy.
    const back = noteAfterRendererGone("n", (id) => store.getNote(id));
    expect(back!.content).toBe("hello, a long paragraph typed offline");
    const outboxBefore = JSON.stringify(store.outbox());
    session = open(back!);
    // The editor emits the loaded text once: not an edit.
    expect(applyEditorChange(session, back, "n", back!.content!, edit)).toBeNull();
    expect(JSON.stringify(store.outbox())).toBe(outboxBefore);

    // Reconnect: it syncs as normal.
    server.online = true;
    engine.setNetwork(true);
    await engine.syncNow();
    expect(server.notes.get("n")!.content).toBe("hello, a long paragraph typed offline");
  });

  it("a server change that arrived while the WebView was gone never replaces the unsynced text", async () => {
    const { server, store, engine } = setup();
    await engine.refresh();
    engine.setNetwork(false);
    engine.edit("n", "phone text, unsynced");
    // A refresh lands while the editor is down (web edited the note).
    server.webEdit("n", "web text");
    store.replaceNotes((await server.list())!.notes);
    expect(noteAfterRendererGone("n", (id) => store.getNote(id))!.content).toBe("phone text, unsynced");
  });

  it("nothing was open: nothing to reload", () => {
    expect(noteAfterRendererGone(null, () => note())).toBeNull();
  });
});
