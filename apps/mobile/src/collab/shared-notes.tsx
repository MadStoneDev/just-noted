// Notes shared with me (milestone e): the Shared panel's list and the one
// open in the editor. The same server code as the web's Shared view and
// shared-note page (GET /api/v1/shared, /api/v1/shared/:shortcode), kept in
// the account's SQLite so the list and the last-opened notes show offline.
//
//  - An editor's changes are saved as the web's are (PATCH: a projection of
//    the shared doc; the server re-checks edit access and never blanks the
//    note). Only while online and live: the doc carries everything else, and
//    offline edits reach it through the editor's collab saves (collab-host).
//  - Access is re-checked while the note is open (every 30 s and on coming
//    back): edit taken away → read-only at once; access removed → closed.
//  - My tags on shared notes live here only (shared_note_tags, mine under
//    RLS), as on the web: they never show in the Notes list's tag filter.
//  - Pin, hide and my manual order (the web's recipient organisation) change
//    my own view only: optimistic, through /api/v1/shared/:shortcode/prefs and
//    /api/v1/shared/order, rolled back if the server refuses (or I'm offline).

import type { SharedItem, SharedNote } from "@justnoted/api-client";
import type { CombinedNote } from "@justnoted/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { accountClient } from "@/lib/supabase";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import type { EditorAdapter } from "@/editor/note-editor";
import { patchShared, sharedNoteAsCombined, sharedOpenState, sharedWithMe } from "./shared-rules";
import { CollabHost } from "./collab-host";
import type { MetaStore } from "./collab-store";

const LIST_KEY = "shared:list";
const noteKey = (shortcode: string) => `shared:note:${shortcode}`;
const viewKey = (shortcode: string) => `shared:view:${shortcode}`;
const SAVE_DELAY_MS = 1500;
const ACCESS_CHECK_MS = 30_000;

export type SharedOpenStatus = "loading" | "ready" | "gone" | "unavailable";

export interface SharedNotesApi {
  items: SharedItem[];
  loading: boolean;
  /** The list couldn't be refreshed (offline): showing the last one. */
  stale: boolean;
  refresh: () => Promise<void>;
  /** The shared note open in the editor (by its share shortcode). */
  active: string | null;
  open: (shortcode: string) => void;
  close: () => void;
  note: SharedNote | null;
  status: SharedOpenStatus;
  /** Why it can't be shown (no access, offline and never opened here). */
  message: string | null;
  adapter: EditorAdapter | null;
  /** My tags on a shared note (they show only in Shared). */
  tagIdsFor: (shortcode: string) => string[];
  setTag: (shortcode: string, tagId: string, on: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Pin / hide in my own view (hide: "With me" notes only). */
  setPinned: (item: SharedItem, pinned: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  setHidden: (item: SharedItem, hidden: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** My manual order for one list: the new items (optimistic) and the order to save. */
  reorder: (source: "granted" | "saved", order: string[], next: SharedItem[]) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** A collaborator renamed the open note (live, title-sync): show it in the header and the list. */
  remoteTitle: (shortcode: string, title: string) => void;
}

const Ctx = createContext<SharedNotesApi | null>(null);

export function useSharedNotes(): SharedNotesApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSharedNotes outside SharedNotesProvider");
  return v;
}

function readJson<T>(raw: string | null): T | null {
  try {
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function SharedNotesProvider({ children }: { children: ReactNode }) {
  const notes = useNotes();
  const accountId = notes.accountId;
  // The provider's functions change on every notes update: read them through a
  // ref, so this storage (and everything built on it) only changes with the account.
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const meta = useMemo(
    () => ({
      get: (k: string) => (accountId ? notesRef.current.getSpaceMeta(accountId, k) : null),
      set: (k: string, v: string | null) => {
        if (accountId) notesRef.current.setSpaceMeta(accountId, k, v);
      },
    }),
    [accountId],
  );
  const [items, setItems] = useState<SharedItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [stale, setStale] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [note, setNote] = useState<SharedNote | null>(null);
  const [status, setStatus] = useState<SharedOpenStatus>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const noteRef = useRef(note);
  noteRef.current = note;

  // Another account (or signed out): its own list; nothing open.
  useEffect(() => {
    setActive(null);
    setNote(null);
    setItems(sharedWithMe(readJson<SharedItem[]>(meta.get(LIST_KEY)) ?? []));
  }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const r = await accountApi(accountId).shared.list();
    setLoading(false);
    if (!r.ok) {
      setStale(true);
      return;
    }
    const list = sharedWithMe(r.notes ?? []);
    setStale(false);
    setItems(list);
    meta.set(LIST_KEY, JSON.stringify(list));
  }, [accountId, meta]);

  useEffect(() => {
    void refresh();
  }, [refresh, notes.online]);

  // Doc states edited offline (any collaborative note, open or not) go up as
  // soon as there's a connection, and whenever the app comes back.
  const store = notes.engineFor("supabase")?.store as MetaStore | undefined;
  useEffect(() => {
    if (!accountId || !store) return;
    const api = accountApi(accountId);
    const host = new CollabHost(store, { load: (t) => api.collab.load(t), save: (t, st) => api.collab.save(t, st) });
    const push = () => {
      if (notes.online) void host.flushPending().catch(() => {});
    };
    push();
    const sub = AppState.addEventListener("change", (st) => st === "active" && push());
    return () => sub.remove();
  }, [accountId, store, notes.online]);

  // ── The open note ──────────────────────────────────────────────────────
  const fetchOpen = useCallback(
    async (shortcode: string, { quiet }: { quiet: boolean }) => {
      if (!accountId) return;
      const r = await accountApi(accountId).shared.get(shortcode);
      if (activeRef.current !== shortcode) return;
      const cached = readJson<SharedNote>(meta.get(noteKey(shortcode)));
      const next = sharedOpenState(r, cached);
      if (next.kind === "ok") {
        meta.set(noteKey(shortcode), JSON.stringify(next.note));
        // Keep what the editor shows (it's live); take the title, access and owner from the server.
        setNote((cur) => (quiet && cur && cur.id === next.note.id ? { ...next.note, content: cur.content } : next.note));
        setStatus("ready");
        setMessage(null);
      } else if (next.kind === "gone") {
        meta.set(noteKey(shortcode), null);
        setStatus("gone");
        setMessage(next.message);
        setNote(null);
        setItems((list) => {
          const out = list.filter((i) => i.shortcode !== shortcode);
          meta.set(LIST_KEY, JSON.stringify(out));
          return out;
        });
      } else if (!quiet) {
        if (cached) {
          setNote(cached);
          setStatus("ready");
          setMessage(null);
        } else {
          setStatus("unavailable");
          setMessage("This shared note hasn't been opened on this phone yet. Connect to open it.");
        }
      }
    },
    [accountId, meta],
  );

  const open = useCallback(
    (shortcode: string) => {
      setActive(shortcode);
      const cached = readJson<SharedNote>(meta.get(noteKey(shortcode)));
      setNote(cached);
      setStatus(cached ? "ready" : "loading");
      setMessage(null);
      void fetchOpen(shortcode, { quiet: false });
    },
    [meta, fetchOpen],
  );
  const close = useCallback(() => {
    setActive(null);
    setNote(null);
  }, []);

  // Re-check access while open: on a timer and on coming back to the app.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => {
      if (AppState.currentState === "active") void fetchOpen(active, { quiet: true });
    }, ACCESS_CHECK_MS);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void fetchOpen(active, { quiet: true });
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [active, fetchOpen]);

  // ── An editor's saves ─────────────────────────────────────────────────
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSave = useRef<{ shortcode: string; content: string } | null>(null);
  const sendSave = useCallback(async () => {
    saveTimer.current = null;
    const p = pendingSave.current;
    pendingSave.current = null;
    if (!p || !accountId) return;
    // No title: the phone can't rename a shared note, and sending the one it
    // opened with would put back a rename made meanwhile (web or owner).
    const r = await accountApi(accountId).shared.save(p.shortcode, { content: p.content, contentFormat: "markdown" });
    // Refused: edit access went. Re-check (read-only, or closed).
    if (!r.ok && (r.status === 403 || r.status === 404)) void fetchOpen(p.shortcode, { quiet: true });
  }, [accountId, fetchOpen]);
  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        void sendSave();
      }
    },
    [active, sendSave],
  );

  const keepLocal = useCallback(
    (shortcode: string, content: string) => {
      const cur = noteRef.current;
      if (!cur || activeRef.current !== shortcode) return;
      const next = { ...cur, content, updated_at: new Date().toISOString() };
      noteRef.current = next;
      meta.set(noteKey(shortcode), JSON.stringify(next));
    },
    [meta],
  );

  const adapter = useMemo<EditorAdapter | null>(() => {
    if (!active || !note) return null;
    const shortcode = active;
    const combined = sharedNoteAsCombined(note);
    return {
      kind: "shared",
      getNote: (id) => (noteRef.current && noteRef.current.id === id ? sharedNoteAsCombined(noteRef.current) : id === combined.id ? combined : null),
      edit: (_n: CombinedNote, md: string) => {
        if (!noteRef.current?.canEdit) return false;
        keepLocal(shortcode, md);
        if (!notes.online) return true; // the doc has it; it merges on reconnect (collab-host)
        pendingSave.current = { shortcode, content: md };
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => void sendSave(), SAVE_DELAY_MS);
        return true;
      },
      adoptPeerText: (_n, md) => keepLocal(shortcode, md),
      readOnly: !note.canEdit,
      getViewState: () => readJson(meta.get(viewKey(shortcode))),
      setViewState: (_n, v) => meta.set(viewKey(shortcode), JSON.stringify(v)),
    };
    // A new adapter when access changes, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, note?.id, note?.canEdit, notes.online, keepLocal, sendSave, meta]);

  // ── My tags on shared notes ───────────────────────────────────────────
  const tagIdsFor = useCallback((shortcode: string) => items.find((i) => i.shortcode === shortcode)?.tagIds ?? [], [items]);
  const setTag = useCallback(
    async (shortcode: string, tagId: string, on: boolean): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!accountId) return { ok: false, error: "Sign in to use tags." };
      const before = items;
      const next = items.map((i) =>
        i.shortcode === shortcode ? { ...i, tagIds: on ? [...new Set([...(i.tagIds ?? []), tagId])] : (i.tagIds ?? []).filter((t) => t !== tagId) } : i,
      );
      setItems(next);
      const sb = accountClient(accountId);
      const { error } = on
        ? await sb.from("shared_note_tags").upsert({ user_id: accountId, shortcode, tag_id: tagId }, { onConflict: "user_id,shortcode,tag_id", ignoreDuplicates: true })
        : await sb.from("shared_note_tags").delete().eq("user_id", accountId).eq("shortcode", shortcode).eq("tag_id", tagId);
      if (error) {
        setItems(before);
        return { ok: false, error: `${error.message}\n\nTagging a note needs a connection.` };
      }
      meta.set(LIST_KEY, JSON.stringify(next));
      return { ok: true };
    },
    [accountId, items, meta],
  );

  // ── Pin, hide, my order ────────────────────────────────────────────────
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const optimistic = useCallback(
    async (next: SharedItem[], send: () => Promise<{ ok: boolean; status: number; error?: string }>): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!accountId) return { ok: false, error: "Sign in first." };
      const before = itemsRef.current;
      setItems(next);
      const r = await send();
      if (!r.ok) {
        setItems(before);
        const offline = r.status === 0 || r.status >= 500;
        return { ok: false, error: offline ? "This needs a connection. Try again when you're online." : r.error || "Couldn't change it." };
      }
      meta.set(LIST_KEY, JSON.stringify(next));
      return { ok: true };
    },
    [accountId, meta],
  );
  const setPinned = useCallback(
    (item: SharedItem, pinned: boolean) => {
      const source = item.source === "saved" ? "saved" : "granted";
      return optimistic(patchShared(itemsRef.current, item, { pinned }), () => accountApi(accountId!).shared.setPrefs(item.shortcode, { source, pinned }));
    },
    [optimistic, accountId],
  );
  const setHidden = useCallback(
    (item: SharedItem, hidden: boolean) =>
      optimistic(patchShared(itemsRef.current, item, { hidden }), () => accountApi(accountId!).shared.setPrefs(item.shortcode, { source: "granted", hidden })),
    [optimistic, accountId],
  );
  const reorder = useCallback(
    (source: "granted" | "saved", order: string[], next: SharedItem[]) => optimistic(next, () => accountApi(accountId!).shared.order(source, order)),
    [optimistic, accountId],
  );

  const remoteTitle = useCallback(
    (shortcode: string, title: string) => {
      if (activeRef.current === shortcode) {
        setNote((cur) => {
          if (!cur || cur.title === title) return cur;
          const next = { ...cur, title };
          meta.set(noteKey(shortcode), JSON.stringify(next));
          return next;
        });
      }
      setItems((list) => {
        if (!list.some((i) => i.shortcode === shortcode && i.title !== title)) return list;
        const out = list.map((i) => (i.shortcode === shortcode ? { ...i, title } : i));
        meta.set(LIST_KEY, JSON.stringify(out));
        return out;
      });
    },
    [meta],
  );

  const value = useMemo<SharedNotesApi>(
    () => ({ items, loading, stale, refresh, active, open, close, note, status, message, adapter, tagIdsFor, setTag, setPinned, setHidden, reorder, remoteTitle }),
    [items, loading, stale, refresh, active, open, close, note, status, message, adapter, tagIdsFor, setTag, setPinned, setHidden, reorder, remoteTitle],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
