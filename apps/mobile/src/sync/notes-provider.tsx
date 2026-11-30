// The app's notes: the guest space (always, as on the web, where a signed-in
// user still sees their "Local" notes) and the signed-in account's space.
// Each is a SyncEngine over its own SQLite file. This provider starts and
// stops them, shows one combined list (core's listNotes: the web's pipeline),
// and drives sync from the app's lifecycle:
//   - launch: the list comes from SQLite at once, then each space reconciles
//   - Realtime postgres_changes (account) and the 12 s foreground poll
//     (account list / guest revision counter), as the web
//   - back to the foreground or back online: reconcile and send the outbox
//   - to the background: send the outbox now (the editor flushes first)

import NetInfo from "@react-native-community/netinfo";
import * as Crypto from "expo-crypto";
import { listNotes, type CombinedNote, type NoteSource, type Notebook } from "@justnoted/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { useAuth } from "@/lib/auth";
import { DEFAULT_LIST, fetchAccountList } from "@/lib/notes";
import { supabase } from "@/lib/supabase";
import { api } from "./api";
import { guestListToNotes, SyncEngine, type SyncState } from "./engine";
import type { FieldsPatch } from "./space-store";
import { accountStore, guestStore } from "./sqlite";
import { subscribeAccountNotes } from "./realtime";

/** The web's VISIBLE_REFRESH_INTERVAL. */
export const FOREGROUND_POLL_MS = 12_000;

export interface NotesApi {
  /** Combined list, sorted like the web. */
  notes: CombinedNote[];
  notebooks: Notebook[];
  /** True until there is something to show: nothing cached yet and the first fetch hasn't answered. */
  loading: boolean;
  /** Just signed in: the account's notes haven't arrived yet (nothing cached for it). */
  accountLoading: boolean;
  signedIn: boolean;
  accountId: string | null;
  activeNoteId: string | null;
  setActiveNoteId: (id: string | null) => void;
  getNote: (id: string) => CombinedNote | null;
  syncState: (note: CombinedNote) => SyncState;
  /** Create a note (in the account when signed in, else as a guest note). Returns its id. */
  newNote: (opts?: { title?: string; content?: string }) => string;
  edit: (note: CombinedNote, markdown: string) => boolean;
  setFields: (note: CombinedNote, patch: FieldsPatch) => void;
  remove: (note: CombinedNote) => void;
  restore: (note: CombinedNote) => void;
  purge: (note: CombinedNote) => void;
  trash: () => Promise<CombinedNote[] | null>;
  refresh: () => Promise<void>;
  /** The note open in the editor (foreground conflict policy, and which note realtime updates go to). */
  setForegroundNote: (note: CombinedNote | null) => void;
  /** Send everything queued now (before background, sign-out). */
  flushOutbox: () => Promise<void>;
  /** Move guest notes into the account (same ids, server side). */
  moveToAccount: (ids: string[]) => Promise<{ moved: string[]; failed: string[] } | null>;
  engineFor: (source: NoteSource) => SyncEngine | null;
  /** Subscribe to server changes to a note (the open editor reloads clean notes). */
  onRemoteNote: (cb: (note: CombinedNote) => void) => () => void;
  onMoved: (cb: (fromId: string, toId: string) => void) => () => void;
  /** After recovering a guest id: reopen the guest space. */
  reloadGuest: () => void;
}

const Ctx = createContext<NotesApi | null>(null);

export function useNotes(): NotesApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useNotes outside NotesProvider");
  return v;
}

function makeGuestEngine(): SyncEngine {
  const store = guestStore();
  return new SyncEngine({
    kind: "guest",
    store,
    api,
    uuid: () => Crypto.randomUUID(),
    fetchList: async () => {
      const r = await api.guest.list();
      return r.ok ? { notes: guestListToNotes(r.notes ?? []) } : null;
    },
  });
}

function makeAccountEngine(userId: string): SyncEngine {
  return new SyncEngine({
    kind: "account",
    store: accountStore(userId),
    api,
    uuid: () => Crypto.randomUUID(),
    fetchList: () => fetchAccountList(userId),
    refreshAuth: async () => !(await supabase.auth.refreshSession()).error,
  });
}

export function NotesProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const accountId = session?.user.id ?? null;

  const [guestEpoch, setGuestEpoch] = useState(0);
  const guest = useMemo(() => makeGuestEngine(), [guestEpoch]);
  const account = useMemo(() => (accountId ? makeAccountEngine(accountId) : null), [accountId]);

  const [tick, setTick] = useState(0);
  const bump = useCallback(() => setTick((t) => t + 1), []);
  const [firstFetchDone, setFirstFetchDone] = useState<{ guest: boolean; account: boolean }>({ guest: false, account: false });
  const remoteCbs = useRef(new Set<(n: CombinedNote) => void>());
  const movedCbs = useRef(new Set<(a: string, b: string) => void>());
  const [activeNoteId, setActiveNoteIdState] = useState<string | null>(null);
  const appActive = useRef(AppState.currentState === "active");

  // Engines: listen, reconcile once, stop on replacement.
  useEffect(() => {
    const engines = [guest, account].filter(Boolean) as SyncEngine[];
    const offs = engines.map((e) =>
      e.on({
        changed: bump,
        remoteNote: (n) => remoteCbs.current.forEach((cb) => cb(n)),
        moved: (a, b) => {
          setActiveNoteIdState((cur) => (cur === a ? b : cur));
          movedCbs.current.forEach((cb) => cb(a, b));
        },
      }),
    );
    for (const e of engines) {
      void e.refresh().finally(() => setFirstFetchDone((f) => ({ ...f, [e.kind]: true })));
      e.wake();
    }
    bump();
    return () => {
      offs.forEach((off) => off());
    };
  }, [guest, account, bump]);

  useEffect(() => () => guest.stop(), [guest]);
  useEffect(() => {
    setFirstFetchDone((f) => ({ ...f, account: false }));
    return () => account?.stop();
  }, [account]);

  // The last open note, per space (restored on launch).
  useEffect(() => {
    const key = "activeNoteId";
    const stored = (account ?? guest).store.getMeta(key) ?? guest.store.getMeta(key);
    setActiveNoteIdState(stored);
  }, [account, guest]);

  const setActiveNoteId = useCallback(
    (id: string | null) => {
      setActiveNoteIdState(id);
      (account ?? guest).store.setMeta("activeNoteId", id);
    },
    [account, guest],
  );

  // Realtime (account).
  useEffect(() => {
    if (!account || !accountId) return;
    let off: (() => void) | null = null;
    const start = () => {
      off?.();
      off = subscribeAccountNotes(accountId, (n, removed) => account.applyRemote(n, removed));
    };
    if (appActive.current) start();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") start();
      else {
        off?.();
        off = null;
      }
    });
    return () => {
      sub.remove();
      off?.();
    };
  }, [account, accountId]);

  // Foreground poll, AppState and NetInfo.
  useEffect(() => {
    const engines = () => [guest, account].filter(Boolean) as SyncEngine[];
    let lastRevision: number | null = null;
    const poll = async () => {
      if (!appActive.current) return;
      if (account) void account.refresh();
      // Guests: one cheap revision GET; the list only when it moved.
      const rev = await api.guest.revision();
      if (rev.ok) {
        if (lastRevision !== null && rev.revision !== lastRevision) void guest.refresh();
        lastRevision = rev.revision;
      }
    };
    const timer = setInterval(poll, FOREGROUND_POLL_MS);
    const appSub = AppState.addEventListener("change", (s) => {
      const wasActive = appActive.current;
      appActive.current = s === "active";
      if (s === "active" && !wasActive) {
        for (const e of engines()) {
          void e.refresh();
          e.wake();
        }
      } else if (s !== "active") {
        for (const e of engines()) void e.drain();
      }
    });
    const netOff = NetInfo.addEventListener((st) => {
      if (st.isConnected && st.isInternetReachable !== false) {
        for (const e of engines()) {
          if (e.offline) {
            e.wake();
            void e.refresh();
          }
        }
      }
    });
    return () => {
      clearInterval(timer);
      appSub.remove();
      netOff();
    };
  }, [guest, account]);

  const engineFor = useCallback(
    (source: NoteSource): SyncEngine | null => (source === "supabase" ? account : guest),
    [account, guest],
  );

  const value = useMemo<NotesApi>(() => {
    const all = [...(account?.notes() ?? []), ...guest.notes()];
    const notebooks = account?.notebooks() ?? [];
    const notes = listNotes(all, notebooks, {}, DEFAULT_LIST);
    const empty = all.length === 0;
    const loading = empty && !(firstFetchDone.guest && (!account || firstFetchDone.account));
    const accountLoading = !!account && !firstFetchDone.account && account.notes().length === 0;
    const byId = (id: string) => all.find((n) => n.id === id) ?? null;
    const eng = (n: CombinedNote) => (n.source === "supabase" ? account : guest);
    return {
      notes,
      notebooks,
      loading,
      accountLoading,
      signedIn: !!account,
      accountId,
      activeNoteId,
      setActiveNoteId,
      getNote: (id) => {
        const n = account?.store.getNote(id) ?? guest.store.getNote(id);
        return n && !n.deletedAt ? n : null;
      },
      syncState: (n) => eng(n)?.syncState(n.id) ?? "synced",
      newNote: (opts) => {
        const target = account ?? guest;
        const now = Date.now();
        const id = Crypto.randomUUID();
        target.create({
          id,
          author: accountId ?? "",
          title: opts?.title ?? "Untitled",
          content: opts?.content ?? "",
          isPinned: false,
          isPrivate: true,
          isCollapsed: false,
          order: 0,
          createdAt: now,
          updatedAt: now,
          source: target.store.source,
          contentFormat: "markdown",
          notebookId: null,
          version: 1,
        });
        return id;
      },
      edit: (n, md) => eng(n)?.edit(n.id, md) ?? false,
      setFields: (n, patch) => eng(n)?.setFields(n.id, patch),
      remove: (n) => eng(n)?.remove(n.id),
      restore: (n) => account?.restore(n),
      purge: (n) => account?.purge(n.id),
      trash: async () => (account ? account.trash() : []),
      refresh: async () => {
        await Promise.all([guest.refresh(), account?.refresh()]);
      },
      setForegroundNote: (n) => {
        guest.foregroundNoteId = n?.source === "redis" ? n.id : null;
        if (account) account.foregroundNoteId = n?.source === "supabase" ? n.id : null;
      },
      flushOutbox: async () => {
        await Promise.all([guest.drain(), account?.drain()]);
      },
      moveToAccount: async (ids) => {
        if (!account) return null;
        // Unsynced guest text first, so what moves is what's on the phone.
        await guest.drain();
        const blocked = guest.store.unsyncedIds();
        const sendable = ids.filter((id) => !blocked.has(id));
        if (sendable.length === 0) return { moved: [], failed: ids };
        const r = await api.guest.moveToAccount(sendable);
        const moved = r.ok ? r.moved : ((r.body?.moved as string[] | undefined) ?? []);
        await Promise.all([guest.refresh(), account.refresh()]);
        return { moved, failed: ids.filter((id) => !moved.includes(id)) };
      },
      engineFor,
      onRemoteNote: (cb) => {
        remoteCbs.current.add(cb);
        return () => remoteCbs.current.delete(cb);
      },
      onMoved: (cb) => {
        movedCbs.current.add(cb);
        return () => movedCbs.current.delete(cb);
      },
      reloadGuest: () => setGuestEpoch((e) => e + 1),
    };
    // tick: re-read the stores whenever an engine reports a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, account, guest, accountId, activeNoteId, setActiveNoteId, firstFetchDone, engineFor]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
