// The note editor: the web's Milkdown editor in a WebView (packages/editor-web,
// bundled into the app as one HTML file), with the native formatting bar above
// the keyboard. PLAN.md §2 and §3.
//
//  - One WebView for the app's lifetime; switching notes sends `load`.
//  - Every `change` (≤ ~200 ms after the keystroke) goes through EditorSession
//    (decideEditorChange) and, if it's an edit, straight to SQLite (the
//    write-ahead); the network save follows from the outbox.
//  - Before the note changes, and when the app goes to the background, the
//    editor is flushed (`flush` → any unsent change → `flushed`).
//  - The WebView's renderer can be killed by the OS (iOS under memory
//    pressure, Android rarely): it's remounted and the note reloaded from
//    SQLite, so at most the last ~200 ms of typing can be lost (recovery.ts).
//  - A newer server copy of the open note (realtime, poll) replaces the
//    editor's text only when this device has nothing unsynced for it and the
//    user isn't mid-typing, and the note isn't collaborative.
//  - Live collaboration (milestone e, `collab`): the editor joins the note's
//    Yjs room (the web's); its doc is loaded and saved through CollabHost
//    (SQLite first, then /api/v1/collab). Peers' edits arrive as `change`
//    with origin "remote": kept on the phone, never saved from here.
//  - `adapter`: what the editor shows and where edits go. Default: the
//    phone's own notes; a note shared with me brings its own (shared-notes).

import { EMPTY_ACTIVE, type ActiveState } from "@justnoted/editor-web/active-state";
import {
  BRIDGE_VERSION,
  parseFromEditor,
  type CaretLink,
  type EditorTheme,
  type FormatCommand,
  type HScrollRect,
  type ToEditor,
} from "@justnoted/editor-web/bridge";
import type { CombinedNote } from "@justnoted/core";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentRef } from "react";
import * as haptics from "@/lib/haptics";
import { AppState, Keyboard, Linking, Platform, StyleSheet, Text, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useReducedMotion, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDrawer } from "@/navigation/drawer";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { EDITOR_HTML, EDITOR_HTML_HASH } from "./editor-html.generated";
import { EditorSession } from "./editor-session";
import { applyEditorChange, noteAfterRendererGone, onEditorCrashRequest } from "./recovery";
import { barBottomPadding } from "./bar-inset";
import { FORMAT_BAR_HEIGHT, FormatBar } from "./format-bar";
import { UrlPrompt } from "./url-prompt";
import { LinkPopover } from "./link-popover";
import { onRestoreRequest, takeRestore } from "./restore-bus";
import NetInfo from "@react-native-community/netinfo";
import type { EditorCollab } from "@/collab/use-collab";
import type { NoteHeader, NoteViewState } from "@justnoted/editor-web/bridge";
import { SpeakSheet } from "@/speak/speak-sheet";
import type { Audience, SpokenFrom } from "@/speak/speak-rules";
import { SpokenInserts } from "./spoken-insert";
import { registerAnchors, registerHtmlExport } from "./html-bus";

/** What the editor shows and where its edits go. */
export interface EditorAdapter {
  kind: "own" | "shared";
  getNote: (id: string) => CombinedNote | null;
  edit: (note: CombinedNote, markdown: string) => boolean;
  /** Peers' edits (live collaboration): kept, not saved. */
  adoptPeerText: (note: CombinedNote, markdown: string) => void;
  readOnly: boolean;
  getViewState: (note: CombinedNote) => NoteViewState | null;
  setViewState: (note: CombinedNote, view: NoteViewState) => void;
}

/** How long "Caps Lock looks to be on" stays before fading, even while typing goes on. */
export const CAPS_HINT_MS = 3500;

export interface NoteEditorHandle {
  /** Send any unsent change to RN (and so to SQLite). Resolves when done (or after a short timeout). */
  flush: () => Promise<void>;
  /** Drop the keyboard and the text selection (the drawer is opening). Nothing refocuses afterwards. */
  blur: () => void;
  /**
   * The person renamed the open note (as they type): in a collaborative note
   * it reaches everyone in the room at once (title-sync). Saving it is the
   * caller's, as before.
   */
  renamed: (noteId: string, title: string) => void;
}

/** If the user typed in the last this-many ms, a remote copy waits rather than replacing the text. */
const TYPING_QUIET_MS = 2500;

function editorTheme(theme: Theme, bottomInset: number, reduceMotion: boolean): EditorTheme {
  const c = theme.colors;
  return {
    scheme: theme.scheme,
    colors: {
      canvas: c.canvas,
      ink: c.ink,
      ink2: c.ink2,
      ink3: c.ink3,
      ink4: c.ink4,
      hairline: c.hairline,
      raised: c.raised,
      raisedSoft: c.raisedSoft,
      accentText: c.accentText,
      accentFill: c.accentFill,
      accentTint: c.accentTint,
      warnTint: c.warnTint,
      warn: c.warn,
    },
    fontSize: 18,
    bottomInset,
    reduceMotion,
  };
}

export type CollabStatus = "off" | "connecting" | "ready" | "unavailable";

export const NoteEditor = forwardRef<
  NoteEditorHandle,
  {
    note: CombinedNote | null;
    focusOnOpen?: boolean;
    onFocusChange?: (focused: boolean) => void;
    adapter?: EditorAdapter;
    collab?: EditorCollab | null;
    onCollabStatus?: (status: CollabStatus) => void;
    /** The person typed (presence: "editing now"). */
    onUserInput?: () => void;
    /** Someone else in the room renamed the note (live collaboration): show it; they save it. */
    onRemoteTitle?: (noteId: string, title: string) => void;
    /** The top of the note (banner, large title, status line), drawn in the page so it scrolls with the text. */
    header?: NoteHeader | null;
    /** Renaming in the header's title: started, typed, done (save it). */
    onTitleFocus?: (noteId: string) => void;
    onTitleInput?: (noteId: string, title: string) => void;
    onTitleDone?: (noteId: string, title: string) => void;
    /** "Speak into this note" in the formatting bar (the server's switch). */
    speakOn?: boolean;
    /** Who sees words put into this note. */
    spokenTo?: Audience;
    /** Spoken words that couldn't go into the note: keep them somewhere else (the same storage as `from`). */
    onWordsNotInserted?: (text: string, from: SpokenFrom) => void;
    /** The header's sync dot was tapped. */
    onStatusTap?: () => void;
    /** The large title went out of sight under the bar (true), or came back. */
    onTitleCollapsed?: (collapsed: boolean) => void;
  }
>(
  function NoteEditor(
    { note, focusOnOpen = false, onFocusChange, adapter: adapterProp, collab = null, onCollabStatus, onUserInput, onRemoteTitle, header = null, speakOn = false, spokenTo = "account", onWordsNotInserted, ...headerEvents },
    ref,
  ) {
    const headerEventsRef = useRef(headerEvents);
    headerEventsRef.current = headerEvents;
    const onUserInputRef = useRef(onUserInput);
    onUserInputRef.current = onUserInput;
    const onRemoteTitleRef = useRef(onRemoteTitle);
    onRemoteTitleRef.current = onRemoteTitle;
    const notes = useNotes();
    const ownAdapter = useMemo<EditorAdapter>(
      () => ({
        kind: "own",
        getNote: (id) => notes.getNote(id),
        edit: (n, md) => notes.edit(n, md),
        adoptPeerText: (n, md) => notes.adoptPeerText(n, md),
        readOnly: false,
        getViewState: (n) => notes.getViewState(n),
        setViewState: (n, v) => notes.setViewState(n, v),
      }),
      [notes],
    );
    const adapter = adapterProp ?? ownAdapter;
    const adapterRef = useRef(adapter);
    adapterRef.current = adapter;
    const collabRef = useRef(collab);
    collabRef.current = collab;
    const onCollabStatusRef = useRef(onCollabStatus);
    onCollabStatusRef.current = onCollabStatus;
    const theme = useTheme();
    const web = useRef<ComponentRef<typeof WebView>>(null);
    const [webKey, setWebKey] = useState(0);
    const webKeyRef = useRef(0);
    webKeyRef.current = webKey;
    const [ready, setReady] = useState(false);
    const [focused, setFocused] = useState(false);
    /** The large title (in the page too) has the keyboard. It never sends `focus`: that's the text's. */
    const [inTitle, setInTitle] = useState(false);
    /** The keyboard is in the note, text or title: the formatting bar shows, with its microphone. */
    const editing = focused || inTitle;
    const [active, setActive] = useState<ActiveState>(EMPTY_ACTIVE);
    const [urlAsk, setUrlAsk] = useState<{ requestId: string; label: string } | null>(null);
    const [link, setLink] = useState<CaretLink | null>(null);
    const [capsHint, setCapsHint] = useState(false);
    const capsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [boxWidth, setBoxWidth] = useState(0);
    /** Android test crash: load chrome://crash (a native load, so the renderer really dies). */
    const [crashing, setCrashing] = useState(false);
    /** The note open when the renderer died: reloaded from SQLite once the new WebView is ready. */
    const crashedNoteId = useRef<string | null>(null);
    const session = useRef<EditorSession | null>(null);
    const loadedNote = useRef<CombinedNote | null>(null);
    const lastInputAt = useRef(0);
    const flushWaiters = useRef(new Map<string, () => void>());
    const flushSeq = useRef(0);
    const notesRef = useRef(notes);
    notesRef.current = notes;

    // ── Layout around the keyboard ────────────────────────────────────────
    // The note area ends above the formatting bar; the bar sits directly on
    // the keyboard and follows it frame by frame (keyboard-controller's
    // height is negative: how far up the keyboard reaches). With the keyboard
    // down, the bar clears the OS gesture bar / 3-button bar / home indicator.
    const insets = useSafeAreaInsets();
    const keyboard = useReanimatedKeyboardAnimation();
    const barShown = useSharedValue(0);
    useEffect(() => {
      barShown.value = editing ? 1 : 0;
    }, [editing, barShown]);
    const contentStyle = useAnimatedStyle(() => {
      const lift = Math.max(0, -keyboard.height.value);
      const bar = barShown.value ? FORMAT_BAR_HEIGHT + barBottomPadding(insets.bottom, keyboard.progress.value) : 0;
      return { paddingBottom: lift + bar };
    });
    const barStyle = useAnimatedStyle(() => ({
      transform: [{ translateY: Math.min(0, keyboard.height.value) }],
      paddingBottom: barBottomPadding(insets.bottom, keyboard.progress.value),
    }));

    // ── The drawer: open with a rightward swipe on the note, but never from a
    // wide table or code block (their positions come from the editor).
    const drawer = useDrawer();
    const webOrigin = useRef({ x: 0, y: 0 });
    const lastRects = useRef<HScrollRect[]>([]);
    const scrollable = drawer.scrollableRects;
    const pushRects = useCallback(() => {
      if (!scrollable) return;
      const o = webOrigin.current;
      scrollable.value = lastRects.current.map((r) => ({ x: r.x + o.x, y: r.y + o.y, w: r.w, h: r.h }));
    }, [scrollable]);
    const onScrollableRects = useCallback(
      (rects: HScrollRect[]) => {
        lastRects.current = rects;
        pushRects();
      },
      [pushRects],
    );
    const webBox = useRef<ComponentRef<typeof View>>(null);
    const measureWeb = useCallback(() => {
      webBox.current?.measureInWindow((x, y) => {
        webOrigin.current = { x, y };
        pushRects();
      });
    }, [pushRects]);

    const send = useCallback((msg: ToEditor) => {
      web.current?.injectJavaScript(`window.__jn && window.__jn.receive(${JSON.stringify(JSON.stringify(msg))}); true;`);
    }, []);

    const flush = useCallback((): Promise<void> => {
      const n = loadedNote.current;
      if (!n || !ready) return Promise.resolve();
      const requestId = `f${++flushSeq.current}`;
      return new Promise<void>((resolve) => {
        const done = () => {
          flushWaiters.current.delete(requestId);
          resolve();
        };
        flushWaiters.current.set(requestId, done);
        setTimeout(done, 600);
        send({ type: "flush", noteId: n.id, requestId });
      });
    }, [ready, send]);

    useImperativeHandle(
      ref,
      () => ({
        flush,
        blur: () => {
          send({ type: "blur" });
          Keyboard.dismiss();
        },
        renamed: (noteId: string, title: string) => {
          if (loadedRoom.current === noteId) send({ type: "title", noteId, title });
        },
      }),
      [flush, send],
    );

    const load = useCallback(
      (n: CombinedNote, focus: boolean) => {
        session.current = new EditorSession(n.id, n.content ?? "");
        loadedNote.current = n;
        setActive(EMPTY_ACTIVE);
        setLink(null);
        const c = collabRef.current;
        const collabConfig = c && c.config.roomKey === n.id ? c.config : null;
        loadedRoom.current = collabConfig?.roomKey ?? null;
        onCollabStatusRef.current?.(collabConfig ? "connecting" : "off");
        const readOnly = adapterRef.current.readOnly;
        send({
          type: "load",
          noteId: n.id,
          markdown: n.content ?? "",
          contentFormat: n.contentFormat === "html" ? "html" : "markdown",
          readOnly,
          placeholder: readOnly ? "" : "Start writing…",
          focus: focus && !readOnly,
          // Where the reader was (scroll and caret), restored without the keyboard.
          view: focus ? null : adapterRef.current.getViewState(n),
          collab: collabConfig ? { ...collabConfig, title: n.title ?? "" } : null,
        });
      },
      [send],
    );
    /** The Yjs room the loaded note joined (null: not collaborative). */
    const loadedRoom = useRef<string | null>(null);
    /** Where each note that joined a room saves its doc (a closing note's last save arrives after the switch). */
    const collabFor = useRef(new Map<string, EditorCollab>());
    if (collab) collabFor.current.set(collab.config.roomKey, collab);

    // PDF and print: the open note as the editor renders it.
    const htmlWaiters = useRef(new Map<string, (html: string | null) => void>());
    useEffect(() => {
      registerHtmlExport((id) => {
        if (!ready || loadedNote.current?.id !== id) return Promise.resolve(null);
        const requestId = `h${++flushSeq.current}`;
        return new Promise((resolve) => {
          const t = setTimeout(() => (htmlWaiters.current.delete(requestId), resolve(null)), 3000);
          htmlWaiters.current.set(requestId, (html) => (clearTimeout(t), htmlWaiters.current.delete(requestId), resolve(html)));
          send({ type: "exportHtml", noteId: id, requestId });
        });
      });
      return () => registerHtmlExport(null);
    }, [ready, send]);

    // Chat quotes: capture the selection, or jump to a quote (live notes only).
    const anchorWaiters = useRef(new Map<string, (v: unknown) => void>());
    useEffect(() => {
      const ask = <T,>(id: string, fallback: T, msg: (requestId: string) => ToEditor): Promise<T> => {
        if (!ready || loadedNote.current?.id !== id) return Promise.resolve(fallback);
        const requestId = `a${++flushSeq.current}`;
        return new Promise<T>((resolve) => {
          const t = setTimeout(() => (anchorWaiters.current.delete(requestId), resolve(fallback)), 3000);
          anchorWaiters.current.set(requestId, (v) => (clearTimeout(t), anchorWaiters.current.delete(requestId), resolve(v as T)));
          send(msg(requestId));
        });
      };
      registerAnchors({
        capture: (id) => ask(id, null, (requestId) => ({ type: "captureAnchor", noteId: id, requestId })),
        show: (id, anchor) => ask(id, false, (requestId) => ({ type: "showAnchor", noteId: id, requestId, anchor })),
      });
      return () => registerAnchors(null);
    }, [ready, send]);

    // Speak into this note: the sheet belongs to the note it was opened from,
    // and the words go in where its caret was. If they can't (the note was
    // closed or turned read-only meanwhile, or the editor page is stuck or
    // gone: spoken-insert.ts), they're handed over to be kept as a new note in
    // the same storage: never lost, never in both.
    const [speakingInto, setSpeakingInto] = useState<{ id: string; from: SpokenFrom } | null>(null);
    const onWordsNotInsertedRef = useRef(onWordsNotInserted);
    onWordsNotInsertedRef.current = onWordsNotInserted;
    const openSpeak = useCallback(() => {
      const n = loadedNote.current;
      if (!n) return;
      haptics.tap();
      send({ type: "blur" });
      Keyboard.dismiss();
      setSpeakingInto({ id: n.id, from: { place: n.source === "supabase" ? "account" : "phone", accountId: notesRef.current.accountId } });
    }, [send]);
    /** Back to typing once the sheet has slid away: the formatting bar (and its Undo) is there again. */
    const backToTyping = useCallback(
      (id: string) =>
        setTimeout(() => {
          if (loadedNote.current?.id === id && !adapterRef.current.readOnly) send({ type: "focus" });
        }, 400),
      [send],
    );
    const replacePageRef = useRef(() => {});
    const inserts = useMemo(
      () =>
        new SpokenInserts({
          send,
          noteText: (id) => adapterRef.current.getNote(id)?.content ?? "",
          replacePage: () => replacePageRef.current(),
        }),
      [send],
    );
    // The editor is leaving the screen, its page with it.
    useEffect(() => () => inserts.pageGone(), [inserts]);
    const insertSpoken = useCallback(
      async (id: string, text: string, from: SpokenFrom) => {
        const ok = loadedNote.current?.id === id && (await inserts.insert(id, text));
        if (!ok) onWordsNotInsertedRef.current?.(text, from);
      },
      [inserts],
    );

    // Sign-out and account switches flush the editor first.
    useEffect(() => {
      notesRef.current.registerEditorFlush(flush);
      return () => notesRef.current.registerEditorFlush(null);
    }, [flush]);

    // Load the note when it changes (flushing the previous one first), and
    // again from SQLite when a new WebView is ready after a renderer crash.
    const noteId = note?.id ?? null;
    // The note becoming (or ceasing to be) collaborative while open reloads it
    // into (out of) its Yjs room, after handing over what was typed.
    const roomKey = collab && collab.config.roomKey === noteId ? collab.config.roomKey : null;
    // The server's channels turning private (or back) rejoins the room the same way the web does.
    const roomPrivate = roomKey ? !!collab?.config.realtime.private : false;
    const adapterKind = adapter.kind;
    useEffect(() => {
      if (!ready) return;
      const prev = loadedNote.current;
      const crashed = crashedNoteId.current;
      crashedNoteId.current = null;
      const get = adapterRef.current.getNote;
      const fresh = crashed && crashed === noteId ? noteAfterRendererGone(crashed, get) : noteId ? get(noteId) : null;
      void (async () => {
        if (prev) await flush();
        if (fresh) load(fresh, focusOnOpen);
        else {
          // Nothing to show (signed out, deleted elsewhere): clear the editor
          // rather than leave another note's text on screen.
          loadedNote.current = null;
          session.current = null;
          send({ type: "load", noteId: "", markdown: "", contentFormat: "markdown", readOnly: true, placeholder: "", focus: false });
        }
      })();
      notesRef.current.setForegroundNote(adapterRef.current.kind === "own" ? fresh : null);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [noteId, ready, roomKey, roomPrivate, adapterKind]);

    // Android: the keyboard put away with Back (or the keyboard's own button)
    // ends editing, exactly like the bar's dismiss button: the editor lets go
    // of its focus. Left focused with no keyboard, the next tap anywhere in
    // the note (a checkbox included) brought the keyboard back and scrolled
    // the note to the caret.
    const focusedRef = useRef(false);
    focusedRef.current = editing;
    const urlAskRef = useRef(urlAsk);
    urlAskRef.current = urlAsk;
    useEffect(() => {
      if (Platform.OS !== "android") return;
      const sub = Keyboard.addListener("keyboardDidHide", () => {
        // Not while the link prompt has the keyboard (it hands the editor its answer).
        if (focusedRef.current && !urlAskRef.current) send({ type: "blur" });
      });
      return () => sub.remove();
    }, [send]);

    // Read-only changed for the open note (a recipient's edit access changed).
    const readOnly = adapter.readOnly;
    useEffect(() => {
      const n = loadedNote.current;
      if (ready && n) send({ type: "readOnly", noteId: n.id, readOnly });
    }, [readOnly, ready, send]);

    // A refreshed access token for the Realtime socket.
    const token = collab?.config.realtime.accessToken ?? null;
    useEffect(() => {
      if (ready && token) send({ type: "setToken", accessToken: token });
    }, [token, ready, send]);

    // Back online: the editor re-exchanges its doc and saves; unsent doc states go up.
    useEffect(
      () =>
        NetInfo.addEventListener((st) => {
          if (st.isConnected === false) return;
          send({ type: "wake" });
          void collabRef.current?.host.flushPending().catch(() => {});
        }),
      [send],
    );

    // Foreground note: off while the app is in the background (replays use background writes).
    useEffect(() => {
      const sub = AppState.addEventListener("change", (s) => {
        if (s === "active") {
          notesRef.current.setForegroundNote(adapterRef.current.kind === "own" ? loadedNote.current : null);
          // Realtime dropped while in the background: rejoin and re-exchange the doc.
          send({ type: "wake" });
          void collabRef.current?.host.flushPending().catch(() => {});
        } else {
          // Flush first, then the provider sends the outbox.
          void flush().then(() => notesRef.current.flushOutbox());
          notesRef.current.setForegroundNote(null);
        }
      });
      return () => sub.remove();
    }, [flush, send]);

    useEffect(() => () => notesRef.current.setForegroundNote(null), []);

    // A newer server copy of the open note.
    useEffect(
      () =>
        notes.onRemoteNote((remote) => {
          const cur = loadedNote.current;
          if (!cur || remote.id !== cur.id) return;
          // Collaborative: the shared doc is the truth, and it's live already.
          if (loadedRoom.current === cur.id) return;
          if (notesRef.current.syncState(remote) !== "synced") return;
          if (Date.now() - lastInputAt.current < TYPING_QUIET_MS) return;
          if ((remote.content ?? "") === (cur.content ?? "")) return;
          // Never swap real text for an empty copy that isn't newer.
          if (!(remote.content ?? "").trim() && (cur.content ?? "").trim() && (remote.version ?? 1) <= (cur.version ?? 1)) return;
          load(remote, false);
        }),
      [notes, load],
    );

    // Theme (and the first paint's background, before the bundle runs).
    // A small fixed space below the last line: the formatting bar sits outside
    // the WebView, so the note never needs to scroll under it.
    const reduceMotion = useReducedMotion();
    const themeMsg = useMemo(() => editorTheme(theme, 24, reduceMotion), [theme, reduceMotion]);
    useEffect(() => {
      if (ready) send({ type: "theme", theme: themeMsg });
    }, [ready, themeMsg, send]);
    const beforeContent = useMemo(
      () => `window.__jnTheme = ${JSON.stringify(themeMsg)}; true;`,
      // Only the first paint uses this; later changes go as `theme` messages.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [webKey],
    );

    // The top of the note: sent whenever it says something new (and to a new WebView).
    const headerKey = JSON.stringify(header);
    useEffect(() => {
      if (ready) send({ type: "header", header });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, headerKey, send]);

    // Restoring a version (History screen): through the editor, as an edit.
    const applyPendingRestore = useCallback(() => {
      const n = loadedNote.current;
      const r = takeRestore(n?.id ?? null);
      if (!r || !n) return;
      send({ type: "replaceContent", noteId: n.id, markdown: r.content, contentFormat: r.contentFormat });
    }, [send]);

    const onMessage = useCallback(
      (e: WebViewMessageEvent) => {
        const m = parseFromEditor(e.nativeEvent.data);
        if (!m) return;
        const s = session.current;
        switch (m.type) {
          case "ready":
            if (m.version !== BRIDGE_VERSION) {
              console.warn(`[editor] bridge version ${m.version}, app expects ${BRIDGE_VERSION} (bundle ${EDITOR_HTML_HASH})`);
            }
            setReady(true);
            return;
          case "loaded":
            if (s?.noteId === m.noteId) s.loaded();
            applyPendingRestore();
            return;
          case "inputSeen":
            if (s?.noteId === m.noteId) {
              s.inputSeen();
              lastInputAt.current = Date.now();
              onUserInputRef.current?.();
            }
            return;
          case "change": {
            const cur = loadedNote.current;
            if (!cur || cur.id !== m.noteId) return;
            if (m.origin === "remote") {
              // Only other people's edits: kept on the phone, not saved from here.
              s?.adopt(m.markdown);
              adapterRef.current.adoptPeerText(cur, m.markdown);
              loadedNote.current = { ...cur, content: m.markdown };
              return;
            }
            if (m.origin === "reproject") {
              // The doc held text the note's content didn't: save it (as the web's editor does).
              s?.adopt(m.markdown);
              if ((cur.content ?? "") !== m.markdown && adapterRef.current.edit(cur, m.markdown)) loadedNote.current = { ...cur, content: m.markdown };
              return;
            }
            const next = applyEditorChange(s, cur, m.noteId, m.markdown, adapterRef.current.edit);
            if (next) loadedNote.current = next;
            return;
          }
          case "collabLoad": {
            const c = collabRef.current;
            if (!c || c.config.roomKey !== m.noteId) {
              send({ type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: false, state: null, localStates: [] });
              return;
            }
            void c.host
              .load(m.noteId, c.target)
              .catch(() => ({ ok: false as const }))
              .then((r) =>
                send(
                  r.ok
                    ? { type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: true, state: r.state, localStates: r.localStates }
                    : { type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: false, state: null, localStates: [] },
                ),
              );
            return;
          }
          case "collabSave": {
            // The open note's, or the last state of a note just closed (kept for it).
            const cur = collabRef.current;
            const c = cur && cur.config.roomKey === m.noteId ? cur : collabFor.current.get(m.noteId);
            if (!c) {
              send({ type: "collabSaved", noteId: m.noteId, requestId: m.requestId, state: null });
              return;
            }
            void c.host
              .save(m.noteId, c.target, m.state)
              .catch(() => null)
              .then((merged) => send({ type: "collabSaved", noteId: m.noteId, requestId: m.requestId, state: merged }));
            return;
          }
          case "html":
            htmlWaiters.current.get(m.requestId)?.(m.html);
            return;
          case "anchor":
            anchorWaiters.current.get(m.requestId)?.(m.anchor);
            return;
          case "anchorShown":
            anchorWaiters.current.get(m.requestId)?.(m.ok);
            return;
          case "textInserted":
            inserts.answered(m.requestId, m.ok);
            return;
          case "title":
            if (loadedNote.current?.id === m.noteId) onRemoteTitleRef.current?.(m.noteId, m.title);
            return;
          case "collabState":
            if (loadedNote.current?.id === m.noteId) onCollabStatusRef.current?.(m.state);
            return;
          case "flushed":
            flushWaiters.current.get(m.requestId)?.();
            return;
          case "selection":
            if (s?.noteId === m.noteId) setActive(m.active);
            return;
          case "focus":
            setFocused(true);
            onFocusChange?.(true);
            return;
          case "blur":
            setFocused(false);
            setCapsHint(false);
            onFocusChange?.(false);
            return;
          case "askUrl":
            setUrlAsk({ requestId: m.requestId, label: m.label });
            return;
          case "haptic":
            haptics.tap();
            return;
          case "hscrollRects":
            onScrollableRects(m.rects);
            return;
          case "link":
            if (loadedNote.current?.id === m.noteId) setLink(m.link);
            return;
          case "capsHint":
            if (capsTimer.current) clearTimeout(capsTimer.current);
            capsTimer.current = null;
            setCapsHint(m.show);
            if (m.show) capsTimer.current = setTimeout(() => setCapsHint(false), CAPS_HINT_MS);
            return;
          case "titleFocus":
            setInTitle(true);
            headerEventsRef.current.onTitleFocus?.(m.noteId);
            return;
          case "titleInput":
            headerEventsRef.current.onTitleInput?.(m.noteId, m.title);
            return;
          case "titleDone":
            setInTitle(false);
            headerEventsRef.current.onTitleDone?.(m.noteId, m.title);
            return;
          case "statusTap":
            headerEventsRef.current.onStatusTap?.();
            return;
          case "titleCollapsed":
            headerEventsRef.current.onTitleCollapsed?.(m.collapsed);
            return;
          case "viewState": {
            const n = loadedNote.current;
            if (n && n.id === m.noteId) adapterRef.current.setViewState(n, m.view);
            return;
          }
          case "error":
            console.warn("[editor]", m.message);
            return;
        }
      },
      [onFocusChange, onScrollableRects, send, applyPendingRestore, inserts],
    );

    useEffect(() => onRestoreRequest(applyPendingRestore), [applyPendingRestore]);

    // The renderer died: remount and reload the note from SQLite (recovery.ts).
    const onRendererGone = useCallback(() => {
      crashedNoteId.current = loadedNote.current?.id ?? crashedNoteId.current;
      setReady(false);
      headerEventsRef.current.onTitleCollapsed?.(false);
      setCrashing(false);
      setFocused(false);
      setInTitle(false);
      onFocusChange?.(false);
      loadedNote.current = null;
      session.current = null;
      // Nobody will answer a pending flush now: release it (everything handed over is in SQLite).
      for (const done of [...flushWaiters.current.values()]) done();
      inserts.pageGone();
      setWebKey((k) => k + 1);
    }, [onFocusChange, inserts]);
    replacePageRef.current = onRendererGone;

    // Settings → Testing → "Crash the editor".
    useEffect(
      () =>
        onEditorCrashRequest(() => {
          if (Platform.OS === "android") {
            setCrashing(true);
            const key = webKeyRef.current;
            // If this WebView build doesn't crash on it, recover anyway.
            setTimeout(() => {
              if (webKeyRef.current === key) onRendererGone();
            }, 4000);
          } else {
            onRendererGone();
          }
        }),
      [onRendererGone],
    );

    const onCommand = useCallback(
      (command: FormatCommand) => {
        const n = loadedNote.current;
        if (n) send({ type: "command", noteId: n.id, command });
      },
      [send],
    );

    useEffect(() => () => {
      if (capsTimer.current) clearTimeout(capsTimer.current);
    }, []);

    const webView = (
          <WebView
            key={webKey}
            ref={web}
            source={crashing ? { uri: "chrome://crash" } : { html: EDITOR_HTML, baseUrl: "https://editor.justnoted.invalid/" }}
            originWhitelist={["*"]}
            injectedJavaScriptBeforeContentLoaded={beforeContent}
            onMessage={onMessage}
            style={{ flex: 1, backgroundColor: theme.colors.canvas }}
            containerStyle={{ backgroundColor: theme.colors.canvas }}
            // No white flash: the WebView's own background is the canvas colour,
            // and the page sets the same before its first paint (__jnTheme).
            javaScriptEnabled
            domStorageEnabled={false}
            cacheEnabled={false}
            hideKeyboardAccessoryView
            keyboardDisplayRequiresUserAction={false}
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            allowsLinkPreview={false}
            setSupportMultipleWindows={false}
            overScrollMode="never"
            textZoom={100}
            webviewDebuggingEnabled={__DEV__}
            onContentProcessDidTerminate={onRendererGone}
            onRenderProcessGone={onRendererGone}
            onShouldStartLoadWithRequest={(req) => {
              // The editor never navigates; a tapped link opens outside.
              if (req.url.startsWith("https://editor.justnoted.invalid") || req.url === "about:blank") return true;
              if (/^(https?|mailto):/i.test(req.url)) void Linking.openURL(req.url).catch(() => {});
              return false;
            }}
          />
    );

    return (
      <View style={styles.fill}>
        <Animated.View style={[styles.fill, contentStyle, { backgroundColor: theme.colors.canvas }]}>
          {drawer.openGestures ? (
            <GestureDetector gesture={drawer.openGestures.content}>
              <View ref={webBox} style={styles.fill} onLayout={(e) => (measureWeb(), setBoxWidth(e.nativeEvent.layout.width))} collapsable={false}>
                {webView}
              </View>
            </GestureDetector>
          ) : (
            <View ref={webBox} style={styles.fill} onLayout={(e) => (measureWeb(), setBoxWidth(e.nativeEvent.layout.width))} collapsable={false}>
              {webView}
            </View>
          )}
          <LinkPopover
            link={focused ? link : null}
            width={boxWidth}
            onEdit={(href, text) => {
              const n = loadedNote.current;
              if (n) send({ type: "linkEdit", noteId: n.id, href, text });
            }}
            onUnlink={() => {
              const n = loadedNote.current;
              if (n) send({ type: "unlink", noteId: n.id });
            }}
          />
        </Animated.View>
        {editing ? (
          <Animated.View style={[styles.bar, { backgroundColor: theme.colors.panel }, barStyle]}>
            {capsHint ? (
              <Animated.View
                entering={reduceMotion ? undefined : FadeIn.duration(150)}
                exiting={reduceMotion ? undefined : FadeOut.duration(400)}
                pointerEvents="none"
                style={[styles.caps, { backgroundColor: theme.colors.raised, borderColor: theme.colors.hairline }]}
                accessibilityLiveRegion="polite"
              >
                <Text style={{ color: theme.colors.ink2, fontSize: 13 }}>Caps Lock looks to be on</Text>
              </Animated.View>
            ) : null}
            <FormatBar
              active={active}
              inTitle={inTitle && !focused}
              onCommand={onCommand}
              onSpeak={speakOn && !readOnly ? openSpeak : null}
              onDismissKeyboard={() => {
                send({ type: "blur" });
                Keyboard.dismiss();
              }}
            />
          </Animated.View>
        ) : null}
        <SpeakSheet
          visible={!!speakingInto}
          enabled={speakOn}
          audience={spokenTo}
          title="Speak into this note"
          onClose={() => {
            if (speakingInto) backToTyping(speakingInto.id);
            setSpeakingInto(null);
          }}
          onWords={(text) => {
            if (speakingInto) void insertSpoken(speakingInto.id, text, speakingInto.from);
          }}
        />
        <UrlPrompt
          label={urlAsk?.label ?? null}
          onDone={(url) => {
            if (urlAsk) send({ type: "url", requestId: urlAsk.requestId, url });
            setUrlAsk(null);
          }}
        />
      </View>
    );
  },
);

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { position: "absolute", left: 0, right: 0, bottom: 0 },
  caps: {
    position: "absolute",
    bottom: "100%",
    alignSelf: "center",
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 3,
  },
});
