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
import * as haptics from "@/lib/haptics";
import { listNotes, normaliseOrdering, reorderManual, sortNotes, type CombinedNote, type NoteSource, type Notebook, type Tag } from "@justnoted/core";
import {
  planLimitOf,
  type CreateNotebookInput,
  type NoteVersion,
  type PlanInfo,
  type TrashList,
  type UpdateNotebookInput,
} from "@justnoted/api-client";
import type { NoteViewState } from "@justnoted/editor-web/bridge";
import { keepAliveWhile } from "@/lib/background-time";
import { QUEUE_PROBLEM_RETRIES } from "@justnoted/core/outbox-rules";
import { noteSyncView, type NoteSyncView } from "./sync-status";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { useAuth } from "@/lib/auth";
import { createTag, DEFAULT_LIST, deleteTag, fetchAccountList, setNoteTag, setNotesTag, updateTag } from "@/lib/notes";
import { accountClient } from "@/lib/supabase";
import { accountActionError, withAuthRetry } from "@/lib/api-errors";

/** Refresh this account's access token (a 401 retry). */
const refreshToken = (accountId: string) => async () => !(await accountClient(accountId).auth.refreshSession()).error;
import { accountApi } from "./api";
import { SyncEngine, type SyncState } from "./engine";
import { editTarget, writeParkedEdit } from "./route-edit";
import { prepareSignOut, prepareSwitch, type SignOutCheck } from "./session-flow";
import { myTags } from "@/lib/list-filter";
import { ACTIVE_NOTE_KEY, resolvePlace, switchSettled, type NotePlace } from "./account-place";
import { cachedOnOpen, fetchOnOpen, launchesFresh, ON_OPEN_META, saveOnOpen } from "@/lib/startup-pref";
import type { OnOpen } from "@justnoted/core";
import type { FieldsPatch } from "./space-store";
import { moveLocalNotesToAccount } from "./move-local";
import { accountStore, localStore } from "./sqlite";
import { subscribeAccountNotes } from "./realtime";

/** After going to the background (or coming back), changes are sent at once for this long. */
export const BACKGROUND_PUSH_WINDOW_MS = 30_000;
export const FOREGROUND_PUSH_WINDOW_MS = 5_000;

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
  /** This launch started fresh (Settings › When I open JustNoted) and nothing has been opened yet. */
  startedFresh: boolean;
  /** The account's "When I open JustNoted" choice (local notes: always "last"). */
  onOpen: OnOpen;
  /** Save it to the account (needs a connection). */
  setOnOpen: (v: OnOpen) => Promise<{ ok: boolean; error?: string }>;
  getNote: (id: string) => CombinedNote | null;
  syncState: (note: CombinedNote) => SyncState;
  /** Create a note (in the account when signed in, else a local note; `where: "phone"`: always a local one). Returns its id. */
  newNote: (opts?: { title?: string; content?: string; where?: "account" | "phone" }) => string;
  edit: (note: CombinedNote, markdown: string) => boolean;
  /**
   * Live collaboration: other people's edits arrived in the open note (this
   * phone typed nothing). Kept on the phone so the list shows them, not sent:
   * the device that typed saves its own. With an edit of ours still queued,
   * the merged text replaces the queued one instead (it carries both).
   */
  adoptPeerText: (note: CombinedNote, markdown: string) => void;
  setFields: (note: CombinedNote, patch: FieldsPatch) => void;
  remove: (note: CombinedNote) => void;
  restore: (note: CombinedNote) => void;
  purge: (note: CombinedNote) => void;
  /** The account's Trash (notes past the retention window already hidden, as on the web); null when it can't be read. */
  trash: () => Promise<TrashList | null>;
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
  /** Before another account becomes active by signing in: flush the editor and send what can be sent. */
  prepareAccountChange: () => Promise<void>;
  /** While switching: the account being switched to (its email), until its notes can show. */
  switchingTo: string | null;
  /** Show "Switching to …" for this account (sign-in adding an account). */
  beginSwitch: (accountId: string) => void;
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
  /**
   * A value kept in a space's own SQLite `meta` (the roadmap board cache):
   * the account's file for an account id (only while it's the active one;
   * otherwise null / not written), `guest.db` for null.
   */
  getSpaceMeta: (accountId: string | null, key: string) => string | null;
  setSpaceMeta: (accountId: string | null, key: string, value: string | null) => void;
  /** The header's sync icon and sheet for a note; null for local notes (they never show it). */
  noteSync: (note: CombinedNote) => NoteSyncView | null;
  /** Where the reader was in a note (scroll, caret), kept on this phone. */
  getViewState: (note: CombinedNote) => NoteViewState | null;
  setViewState: (note: CombinedNote, view: NoteViewState) => void;
  /** Notebooks (account; need a connection): the web's rules and plan cap, through /api/v1. */
  createNotebook: (input: CreateNotebookInput) => Promise<NotebookResult>;
  updateNotebook: (id: string, patch: UpdateNotebookInput) => Promise<NotebookResult>;
  /** Upload a picked image as the notebook's cover (the web's R2 upload; needs a connection). */
  uploadNotebookCover: (id: string, file: { uri: string; mime: string; name: string }) => Promise<NotebookResult>;
  deleteNotebook: (id: string) => Promise<NotebookResult>;
  /**
   * Manual order: move `draggedId` to where `targetId` is (the web's drag to
   * reorder; core reorderManual over the whole manual list, so notes hidden
   * by a filter keep their places). Queued order writes: works offline.
   */
  reorder: (draggedId: string, targetId: string) => void;
  /** Move a note into a notebook (null: loose). Queued: works offline. */
  moveNote: (note: CombinedNote, notebookId: string | null) => void;
  /** My tags (account): not the ones only used on notes shared with me. */
  tags: Tag[];
  /** Every tag the account owns (the vocabulary: duplicate checks, the Shared view later). */
  allTags: Tag[];
  noteTags: Record<string, string[]>;
  createTag: (name: string, color?: string) => Promise<{ ok: true; id?: string } | { ok: false; error: string }>;
  updateTag: (id: string, patch: { name?: string; color?: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
  deleteTag: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  setNoteTag: (note: CombinedNote, tagId: string, on: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Tag or untag several account notes at once (bulk actions; needs a connection). */
  setNotesTag: (notes: CombinedNote[], tagId: string, on: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** The account's plan and limits (cached for offline). Null without an account or before the first answer. */
  plan: PlanInfo | null;
  refreshPlan: () => Promise<PlanInfo | null>;
  /** A note's version history (account notes; needs a connection). */
  versions: (note: CombinedNote) => Promise<{ versions: NoteVersion[]; canFilter: boolean } | { error: string }>;
}

export type NotebookResult =
  | { ok: true; notebook?: Notebook }
  | { ok: false; error: string; /** The plan's cap (Draft notebooks…). */ limit?: { limit: string; max: number } };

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
  // The open note, per space. Read from SQLite DURING render, not in an
  // effect: React runs the screens' effects before this provider's, and the
  // main screen's "nothing open: open the top note" ran first on every cold
  // start and overwrote the remembered note (round 5, Q7).
  const spaceKey = accountId ?? "local";
  const readPlace = () => (account ?? guest).store.getMeta(ACTIVE_NOTE_KEY);
  // "Start fresh": this launch opens nothing (the stored place is kept, so
  // switching back to "Reopen my last note" still finds it).
  const [startedFresh, setStartedFresh] = useState(() => launchesFresh(!!account, account?.store.getMeta(ON_OPEN_META) ?? null));
  const [place, setPlace] = useState<NotePlace>(() => ({ key: spaceKey, id: startedFresh ? null : readPlace() }));
  // Fresh applies to the launch only: another account opens its own place.
  const launchAccount = useRef(accountId);
  useEffect(() => {
    if (accountId !== launchAccount.current) setStartedFresh(false);
  }, [accountId]);
  const [onOpen, setOnOpenState] = useState<OnOpen>(() => cachedOnOpen(account?.store.getMeta(ON_OPEN_META) ?? null));
  const activeNoteId = resolvePlace(place, spaceKey, readPlace);
  const appActive = useRef(AppState.currentState === "active");
  const [online, setOnline] = useState(true);
  const onlineRef = useRef(true);
  const editorFlush = useRef<(() => Promise<void>) | null>(null);
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);

  // The plan (limits shown up front, as on the web). Cached per account for offline.
  const refreshPlan = useCallback(async (): Promise<PlanInfo | null> => {
    if (!account || !accountId) return null;
    const r = await accountApi(accountId).me.plan();
    if (!r.ok) return null;
    const { ok: _ok, status: _status, ...info } = r;
    account.store.setMeta("plan", JSON.stringify(info));
    setPlan(info as PlanInfo);
    return info as PlanInfo;
  }, [account, accountId]);
  useEffect(() => {
    if (!account) {
      setPlan(null);
      return;
    }
    try {
      const cached = account.store.getMeta("plan");
      setPlan(cached ? (JSON.parse(cached) as PlanInfo) : null);
    } catch {
      setPlan(null);
    }
    void refreshPlan();
  }, [account, refreshPlan]);

  // Engines: listen, reconcile once, stop on replacement.
  useEffect(() => {
    const engines = [guest, account].filter(Boolean) as SyncEngine[];
    const offs = engines.map((e) =>
      e.on({
        changed: bump,
        remoteNote: (n) => remoteCbs.current.forEach((cb) => cb(n)),
        moved: (a, b) => {
          setPlace((p) => {
            if (p.id !== a) return p;
            (account ?? guest).store.setMeta(ACTIVE_NOTE_KEY, b);
            return { ...p, id: b };
          });
          movedCbs.current.forEach((cb) => cb(a, b));
        },
        conflict: () => {
          haptics.warn();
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

  // "Switching to …" ends once the target account can show its notes.
  useEffect(() => {
    if (switchTarget && switchSettled(switchTarget, accountId, (account?.notes().length ?? 0) > 0, firstFetchDone.account)) setSwitchTarget(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switchTarget, accountId, firstFetchDone.account, tick]);
  // Never stuck: give up the screen after a while (offline with nothing cached).
  useEffect(() => {
    if (!switchTarget) return;
    const t = setTimeout(() => setSwitchTarget(null), 12_000);
    return () => clearTimeout(t);
  }, [switchTarget]);

  // Each space reopens its own place: an account never falls back to the
  // local space's last note (a new account opens its own first note). The id
  // is written to SQLite synchronously when a note is opened, so it's there
  // even if the app is killed straight after.
  const setActiveNoteId = useCallback(
    (id: string | null) => {
      if (id) setStartedFresh(false);
      setPlace({ key: spaceKey, id });
      (account ?? guest).store.setMeta(ACTIVE_NOTE_KEY, id);
    },
    [account, guest, spaceKey],
  );

  // "When I open JustNoted": the account's choice, cached for the next cold
  // start; re-read on every return to the foreground (it may change on the web).
  useEffect(() => {
    if (!account || !accountId) {
      setOnOpenState("last");
      return;
    }
    setOnOpenState(cachedOnOpen(account.store.getMeta(ON_OPEN_META)));
    const read = () =>
      void fetchOnOpen(accountClient(accountId), accountId)
        .then((v) => {
          if (!v) return;
          account.store.setMeta(ON_OPEN_META, v);
          setOnOpenState(v);
        })
        .catch(() => {});
    read();
    const sub = AppState.addEventListener("change", (st) => st === "active" && read());
    return () => sub.remove();
  }, [account, accountId]);
  const setOnOpen = useCallback(
    async (v: OnOpen): Promise<{ ok: boolean; error?: string }> => {
      if (!account || !accountId) return { ok: false, error: "Sign in to save this to your account." };
      const before = onOpen;
      setOnOpenState(v);
      account.store.setMeta(ON_OPEN_META, v);
      const ok = await saveOnOpen(accountClient(accountId), accountId, v).catch(() => false);
      if (!ok) {
        setOnOpenState(before);
        account.store.setMeta(ON_OPEN_META, before);
        return { ok: false, error: "Couldn't save that. Saving settings needs a connection." };
      }
      return { ok: true };
    },
    [account, accountId, onOpen],
  );

  // Realtime (account).
  useEffect(() => {
    if (!account || !accountId) return;
    let off: (() => void) | null = null;
    const start = () => {
      off?.();
      off = subscribeAccountNotes(accountClient(accountId), accountId, (n, removed, opts) => account.applyRemote(n, removed, opts));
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
        // Back: push and pull at once (and anything the editor hands over
        // as it resumes goes straight out too).
        for (const e of engines()) {
          void e.pushNow(FOREGROUND_PUSH_WINDOW_MS);
          void e.refresh();
        }
      } else if (s !== "active" && wasActive) {
        // Leaving: send now, using what time the OS gives (iOS: a background
        // task; Android keeps the process running for a while). The editor
        // hands over its last keystrokes as it's hidden; they go at once too.
        for (const e of engines()) {
          void keepAliveWhile("sync", () => e.pushNow(BACKGROUND_PUSH_WINDOW_MS).then(() => new Promise((r) => setTimeout(r, 1500))).then(() => e.drain()));
        }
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
      startedFresh,
      onOpen,
      setOnOpen,
      getNote: (id) => {
        const n = account?.store.getNote(id) ?? guest.store.getNote(id);
        return n && !n.deletedAt ? n : null;
      },
      syncState: (n) => eng(n)?.syncState(n.id) ?? "synced",
      newNote: (opts) => {
        const target = opts?.where === "phone" ? guest : (account ?? guest);
        const now = Date.now();
        const id = Crypto.randomUUID();
        target.create({
          id,
          author: target === account ? (accountId ?? "") : "",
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
      adoptPeerText: (n, md) => {
        const e = eng(n);
        if (!e || n.source !== "supabase" || editTarget(n, accountId).kind !== "active") return;
        const cur = e.store.getNote(n.id);
        if (!cur || cur.content === md) return;
        if (e.store.noteOpsInfo(n.id).count > 0) e.edit(n.id, md);
        else {
          e.store.adoptServerNote({ ...cur, content: md, contentFormat: "markdown" });
          bump();
        }
      },
      setFields: (n, patch) => eng(n)?.setFields(n.id, patch),
      remove: (n) => eng(n)?.remove(n.id),
      restore: (n) => account?.restore(n),
      purge: (n) => account?.purge(n.id),
      trash: async () => (account ? account.trash() : { notes: [], retentionDays: 0, graceAnchor: null }),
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
        setSwitchTarget(id);
        await prepareSwitch({ flushEditor: () => editorFlush.current?.() ?? Promise.resolve(), engine: account, online: () => onlineRef.current });
        const r = await auth.switchTo(id, onlineRef.current);
        if (!r.ok) setSwitchTarget(null);
        return r;
      },
      prepareAccountChange: () =>
        prepareSwitch({ flushEditor: () => editorFlush.current?.() ?? Promise.resolve(), engine: account, online: () => onlineRef.current }),
      switchingTo: switchSettled(switchTarget, accountId, (account?.notes().length ?? 0) > 0, firstFetchDone.account)
        ? null
        : (auth.accounts.accounts.find((a) => a.id === switchTarget)?.email ?? "your account"),
      beginSwitch: (id) => setSwitchTarget(id),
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
      noteSync: (n) => {
        if (n.source !== "supabase" || !account) return null;
        const info = account.store.noteOpsInfo(n.id);
        return noteSyncView({
          ops: info.count,
          attempts: info.attempts,
          lastError: info.lastError,
          sending: account.sendingNoteId === n.id,
          online,
          serverNotReady: !!account.serverNotReady,
          accountOps: account.store.outboxCount(),
          problemAfter: QUEUE_PROBLEM_RETRIES,
        });
      },
      getViewState: (n) => {
        try {
          const raw = eng(n)?.store.getMeta(`view:${n.id}`);
          return raw ? (JSON.parse(raw) as NoteViewState) : null;
        } catch {
          return null;
        }
      },
      setViewState: (n, v) => eng(n)?.store.setMeta(`view:${n.id}`, JSON.stringify(v)),
      getPref: (key) => guest.store.getMeta(`pref:${key}`),
      setPref: (key, v) => guest.store.setMeta(`pref:${key}`, v),
      getSpaceMeta: (id, key) => {
        if (id === null) return guest.store.getMeta(`space:${key}`);
        return account && id === accountId ? account.store.getMeta(`space:${key}`) : null;
      },
      setSpaceMeta: (id, key, v) => {
        if (id === null) guest.store.setMeta(`space:${key}`, v);
        else if (account && id === accountId) account.store.setMeta(`space:${key}`, v);
      },
      createNotebook: async (input) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use notebooks." };
        const r = await withAuthRetry(() => accountApi(accountId).notebooks.create(input), refreshToken(accountId));
        if (!r.ok) return { ok: false, error: accountActionError(r, "Creating a notebook needs a connection."), limit: planLimitOf(r) ?? undefined };
        await account.refresh();
        void refreshPlan();
        return { ok: true, notebook: r.notebook };
      },
      updateNotebook: async (id, patch) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use notebooks." };
        const r = await withAuthRetry(() => accountApi(accountId).notebooks.update(id, patch), refreshToken(accountId));
        if (!r.ok) return { ok: false, error: accountActionError(r, "Changing a notebook needs a connection.") };
        await account.refresh();
        return { ok: true, notebook: r.notebook };
      },
      uploadNotebookCover: async (id, file) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use notebooks." };
        const r = await withAuthRetry(() => {
          const form = new FormData();
          // React Native's FormData takes a file as {uri, type, name}.
          form.append("file", { uri: file.uri, type: file.mime, name: file.name } as unknown as Blob);
          return accountApi(accountId).notebooks.uploadCover(id, form);
        }, refreshToken(accountId));
        if (!r.ok) return { ok: false, error: accountActionError(r, "Uploading a cover needs a connection.") };
        await account.refresh();
        return { ok: true };
      },
      deleteNotebook: async (id) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use notebooks." };
        const r = await withAuthRetry(() => accountApi(accountId).notebooks.remove(id), refreshToken(accountId));
        if (!r.ok) return { ok: false, error: accountActionError(r, "Deleting a notebook needs a connection.") };
        await account.refresh();
        void refreshPlan();
        return { ok: true };
      },
      reorder: (draggedId, targetId) => {
        const raw = all.filter((n) => !n.deletedAt);
        const byId = new Map(raw.map((n) => [n.id, n]));
        // The manual order as shown, carrying each note's stored order.
        const full = sortNotes(normaliseOrdering(raw), null).map((n) => byId.get(n.id)!);
        for (const c of reorderManual(full, draggedId, targetId)) {
          const n = byId.get(c.id);
          if (n) eng(n)?.setFields(n.id, { order: c.order });
        }
      },
      moveNote: (n, notebookId) => {
        if (n.source !== "supabase") return;
        account?.setFields(n.id, { notebookId });
      },
      tags: (() => {
        if (!account) return [];
        const t = account.store.tags();
        return myTags(t.tags, t.noteTags, account.notes().filter((n) => !n.deletedAt).map((n) => n.id), t.sharedTagIds);
      })(),
      allTags: account?.store.tags().tags ?? [],
      noteTags: account?.store.tags().noteTags ?? {},
      createTag: async (name, color) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use tags." };
        const r = await createTag(accountClient(accountId), accountId, name, color);
        if (r.ok) await account.refresh();
        return r;
      },
      updateTag: async (id, patch) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use tags." };
        const r = await updateTag(accountClient(accountId), accountId, id, patch);
        if (r.ok) await account.refresh();
        return r;
      },
      deleteTag: async (id) => {
        if (!account || !accountId) return { ok: false, error: "Sign in to use tags." };
        const r = await deleteTag(accountClient(accountId), accountId, id);
        if (r.ok) await account.refresh();
        return r;
      },
      setNoteTag: async (n, tagId, on) => {
        if (!account || !accountId || n.source !== "supabase") return { ok: false, error: "Tags are for notes in your account." };
        // Shown at once; the server list confirms (or undoes) it.
        const cur = account.store.tags();
        const ids = new Set(cur.noteTags[n.id] ?? []);
        if (on) ids.add(tagId);
        else ids.delete(tagId);
        account.store.replaceTags(cur.tags, { ...cur.noteTags, [n.id]: [...ids] });
        bump();
        const r = await setNoteTag(accountClient(accountId), n.id, tagId, on);
        await account.refresh();
        return r.ok ? r : { ok: false, error: `${r.error}\n\nTagging a note needs a connection.` };
      },
      setNotesTag: async (list, tagId, on) => {
        const ids = list.filter((n) => n.source === "supabase").map((n) => n.id);
        if (!account || !accountId || !ids.length) return { ok: false, error: "Tags are for notes in your account." };
        const cur = account.store.tags();
        const next = { ...cur.noteTags };
        for (const id of ids) {
          const set = new Set(next[id] ?? []);
          if (on) set.add(tagId);
          else set.delete(tagId);
          next[id] = [...set];
        }
        account.store.replaceTags(cur.tags, next);
        bump();
        const r = await setNotesTag(accountClient(accountId), ids, tagId, on);
        await account.refresh();
        return r.ok ? r : { ok: false, error: `${r.error}\n\nTagging notes needs a connection.` };
      },
      plan,
      refreshPlan,
      versions: async (n) => {
        if (!accountId || n.source !== "supabase") return { error: "Version history is for notes in your account." };
        const r = await accountApi(accountId).notes.versions(n.id);
        if (!r.ok) return { error: r.status === 0 ? "Version history needs a connection." : r.error };
        return { versions: r.versions, canFilter: r.canFilter };
      },
    };
    // tick: re-read the stores whenever an engine reports a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, account, guest, accountId, activeNoteId, setActiveNoteId, startedFresh, onOpen, setOnOpen, firstFetchDone, engineFor, online, auth, plan, refreshPlan, switchTarget]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
