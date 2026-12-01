// The app's notes: local notes (always; on this device only, no server, no
// account; PLAN.md §4 standalone) and, when signed in, the account's notes,
// synced through /api/v1. Each is a SyncEngine over its own SQLite file. This
// provider starts and stops them, shows one combined list (core's listNotes:
// the web's pipeline), and drives the account's sync from the app's lifecycle:
//   - launch: the list comes from SQLite at once; nothing waits on a server
//   - Realtime postgres_changes and the 12 s foreground poll (signed in)
//   - back to the foreground or back online: reconcile and send the outbox
//   - to the background: send the outbox now (the editor flushes first)
// With no network, or a server without /api/v1 yet, everything keeps working
// and the account's writes wait in its outbox.
//
// Accounts (milestone c): up to five on the phone, one active. Each has its
// own SQLite file, outbox, last place and Supabase client; only the active
// one's engine runs. Switching flushes the editor and sends what it can first
// (session-flow.ts); an edit that still turns up for a note of another
// account is written into THAT account's file, never the active one's.

import NetInfo from "@react-native-community/netinfo";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { listNotes, type CombinedNote, type NoteSource, type Notebook } from "@justnoted/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { useAuth } from "@/lib/auth";
import { createAccountNotebook, DEFAULT_LIST, fetchAccountList } from "@/lib/notes";
import { accountClient } from "@/lib/supabase";
import { accountApi } from "./api";
import { SyncEngine, type SyncState } from "./engine";
import { editTarget, writeParkedEdit } from "./route-edit";
import { prepareSignOut, prepareSwitch, type SignOutCheck } from "./session-flow";
import type { FieldsPatch } from "./space-store";
import { moveLocalNotesToAccount } from "./move-local";
import { accountStore, localStore } from "./sqlite";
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
  /** Create a note (in the account when signed in, else a local note). Returns its id. */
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
  /** The account's sync state as a whole: synced, waiting, or "Sync problem". */
  status: SyncState;
  /** Notes of the active account with changes not yet on the server. */
  unsyncedCount: number;
  /** The phone has a connection (NetInfo). */
  online: boolean;
  /** "Retry now": send everything queued and refresh, ignoring backoff. */
  retrySync: () => Promise<void>;
  /** The editor hands over its unsent change on request (sign-out, switching). */
  registerEditorFlush: (fn: (() => Promise<void>) | null) => void;
  /** Chosen sign-out, step 1: flush, drain, and say whether to ask "Sign out anyway". */
  checkSignOut: () => Promise<SignOutCheck>;
  /** Switch to another account on this phone (flush and send first). */
  switchAccount: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Unsynced notes waiting in another account's file (signed in but not active, or signed out). */
  waitingIn: (accountId: string) => number;
  /** Discard a signed-out account's parked notes (explicit choice only). */
  discardParked: (accountId: string) => void;
  engineFor: (source: NoteSource) => SyncEngine | null;
  /** Subscribe to server changes to a note (the open editor reloads clean notes). */
  onRemoteNote: (cb: (note: CombinedNote) => void) => () => void;
  onMoved: (cb: (fromId: string, toId: string) => void) => () => void;
  /** Signed in, but the server has no /api/v1 yet: the account's changes wait, queued. */
  serverNotReady: boolean;
  /** Notes saved only on this phone (no account). */
  localCount: number;
  /** Move local notes into the signed-in account (on the phone; queued; works offline). Returns how many moved. */
  moveLocalToAccount: (ids?: string[]) => number;
  /** One-time flags kept with the local notes (e.g. "the notice was shown"). */
  getFlag: (key: string) => boolean;
  setFlag: (key: string) => void;
  /** Small per-device settings kept with the local notes (e.g. show private notebooks). */
  getPref: (key: string) => string | null;
  setPref: (key: string, value: string | null) => void;
  /** Create a notebook in the account (needs a connection), then refresh the list. */
  createNotebook: (name: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

/** The app's one sentence about local notes (first launch, the list, Settings). */
export const LOCAL_NOTES_NOTICE = "Notes without an account are saved only on this phone. Sign in to sync and back them up.";

const Ctx = createContext<NotesApi | null>(null);

export function useNotes(): NotesApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useNotes outside NotesProvider");
  return v;
}

function makeAccountEngine(userId: string): SyncEngine {
  const client = accountClient(userId);
  return new SyncEngine({
    kind: "account",
    store: accountStore(userId),
    api: accountApi(userId),
    uuid: () => Crypto.randomUUID(),
    fetchList: () => fetchAccountList(client, userId),
    refreshAuth: async () => !(await client.auth.refreshSession()).error,
  });
}

// Local notes: built before the provider exists, so nothing else opens them first.
function makeLocalEngine(): SyncEngine {
  return new SyncEngine({
    kind: "local",
    store: localStore(),
    // Never called: a local engine has no server (drain and refresh return at once).
    api: new Proxy({}, { get: () => { throw new Error("local notes have no server"); } }) as ReturnType<typeof accountApi>,
    uuid: () => Crypto.randomUUID(),
    fetchList: async () => null,
  });
}

export function NotesProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  // The active account, whether or not its session can be read right now
  // (offline with an expired token): its notes always open.
  const accountId = auth.activeId;

  const guest = useMemo(() => makeLocalEngine(), []);
  const account = useMemo(() => (accountId ? makeAccountEngine(accountId) : null), [accountId]);

  const [tick, setTick] = useState(0);
  const bump = useCallback(() => setTick((t) => t + 1), []);
  // Local notes are read from SQLite at once: nothing to wait for.
  const [firstFetchDone, setFirstFetchDone] = useState<{ guest: boolean; account: boolean }>({ guest: true, account: false });
  const remoteCbs = useRef(new Set<(n: CombinedNote) => void>());
  const movedCbs = useRef(new Set<(a: string, b: string) => void>());
  const [activeNoteId, setActiveNoteIdState] = useState<string | null>(null);
  const appActive = useRef(AppState.currentState === "active");
  const [online, setOnline] = useState(true);
  const onlineRef = useRef(true);
  const editorFlush = useRef<(() => Promise<void>) | null>(null);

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
        conflict: () => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        },
      }),
    );
    if (account) {
      account.setNetwork(onlineRef.current);
      void account.refresh().finally(() => setFirstFetchDone((f) => ({ ...f, account: true })));
      account.wake();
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
      off = subscribeAccountNotes(accountClient(accountId), accountId, (n, removed) => account.applyRemote(n, removed));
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
    // Only the signed-in account syncs; local notes have no server.
    const engines = () => (account ? [account] : []);
    const poll = () => {
      if (appActive.current && account) void account.refresh();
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
      const up = !!st.isConnected && st.isInternetReachable !== false;
      onlineRef.current = up;
      setOnline(up);
      for (const e of engines()) {
        const wasOffline = e.offline;
        e.setNetwork(up);
        if (up && wasOffline) {
          e.wake();
          void e.refresh();
        }
      }
    });
    return () => {
      clearInterval(timer);
      appSub.remove();
      netOff();
    };
  }, [account]);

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
      edit: (n, md) => {
        // A late change for a note of an account that is no longer active
        // (the editor's last keystrokes after a switch): written into that
        // account's own file, where it waits for that account. Never the
        // active account's.
        const target = editTarget(n, accountId);
        if (target.kind === "other-account") return writeParkedEdit(accountStore(target.accountId), n.id, md, Date.now());
        if (target.kind === "nowhere") return false;
        return eng(n)?.edit(n.id, md) ?? false;
      },
      setFields: (n, patch) => eng(n)?.setFields(n.id, patch),
      remove: (n) => eng(n)?.remove(n.id),
      restore: (n) => account?.restore(n),
      purge: (n) => account?.purge(n.id),
      trash: async () => (account ? account.trash() : []),
      refresh: async () => {
        await account?.refresh();
      },
      setForegroundNote: (n) => {
        guest.foregroundNoteId = n?.source === "redis" ? n.id : null;
        if (account) account.foregroundNoteId = n?.source === "supabase" ? n.id : null;
      },
      flushOutbox: async () => {
        await account?.drain();
      },
      status: account?.status() ?? "synced",
      unsyncedCount: account?.unsyncedCount() ?? 0,
      online,
      retrySync: async () => {
        await account?.syncNow();
        bump();
      },
      registerEditorFlush: (fn) => {
        editorFlush.current = fn;
      },
      checkSignOut: () =>
        prepareSignOut({ flushEditor: () => editorFlush.current?.() ?? Promise.resolve(), engine: account, online: () => onlineRef.current }).finally(bump),
      switchAccount: async (id) => {
        if (id === accountId) return { ok: true };
        await prepareSwitch({ flushEditor: () => editorFlush.current?.() ?? Promise.resolve(), engine: account, online: () => onlineRef.current });
        return auth.switchTo(id, onlineRef.current);
      },
      waitingIn: (id) => (id === accountId ? (account?.unsyncedCount() ?? 0) : accountStore(id).unsyncedIds().size),
      discardParked: (id) => {
        if (id === accountId || auth.accounts.accounts.some((a) => a.id === id)) return;
        accountStore(id).discardAll();
        auth.forgetParked(id);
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
      serverNotReady: !!account?.serverNotReady,
      localCount: guest.notes().filter((n) => !n.deletedAt).length,
      moveLocalToAccount: (ids) => {
        if (!account || !accountId) return 0;
        const all = ids ?? guest.notes().filter((n) => !n.deletedAt).map((n) => n.id);
        const moved = moveLocalNotesToAccount(guest, account, accountId, all);
        return moved;
      },
      getFlag: (key) => guest.store.getMeta(`flag:${key}`) === "1",
      setFlag: (key) => guest.store.setMeta(`flag:${key}`, "1"),
      getPref: (key) => guest.store.getMeta(`pref:${key}`),
      setPref: (key, v) => guest.store.setMeta(`pref:${key}`, v),
      createNotebook: async (name) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use notebooks." };
        const order = notebooks.reduce((m, nb) => Math.max(m, nb.displayOrder ?? 0), 0) + 1;
        const res = await createAccountNotebook(accountClient(accountId), accountId, name, order);
        if (res.ok) await account.refresh();
        return res;
      },
    };
    // tick: re-read the stores whenever an engine reports a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, account, guest, accountId, activeNoteId, setActiveNoteId, firstFetchDone, engineFor, online, auth]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
