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
//    SQLite, so at most the last ~200 ms of typing can be lost.
//  - A newer server copy of the open note (realtime, poll) replaces the
//    editor's text only when this device has nothing unsynced for it and the
//    user isn't mid-typing. Live co-editing is milestone (e).

import { EMPTY_ACTIVE, type ActiveState } from "@justnoted/editor-web/active-state";
import { BRIDGE_VERSION, parseFromEditor, type EditorTheme, type FormatCommand, type ToEditor } from "@justnoted/editor-web/bridge";
import type { CombinedNote } from "@justnoted/core";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentRef } from "react";
import { AppState, Keyboard, Linking, StyleSheet, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { EDITOR_HTML, EDITOR_HTML_HASH } from "./editor-html.generated";
import { EditorSession } from "./editor-session";
import { FormatBar } from "./format-bar";
import { UrlPrompt } from "./url-prompt";

export interface NoteEditorHandle {
  /** Send any unsent change to RN (and so to SQLite). Resolves when done (or after a short timeout). */
  flush: () => Promise<void>;
  blur: () => void;
}

/** If the user typed in the last this-many ms, a remote copy waits rather than replacing the text. */
const TYPING_QUIET_MS = 2500;

function editorTheme(theme: Theme, bottomInset: number): EditorTheme {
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
    },
    fontSize: 18,
    bottomInset,
  };
}

export const NoteEditor = forwardRef<NoteEditorHandle, { note: CombinedNote | null; focusOnOpen?: boolean; onFocusChange?: (focused: boolean) => void }>(
  function NoteEditor({ note, focusOnOpen = false, onFocusChange }, ref) {
    const notes = useNotes();
    const theme = useTheme();
    const web = useRef<ComponentRef<typeof WebView>>(null);
    const [webKey, setWebKey] = useState(0);
    const [ready, setReady] = useState(false);
    const [focused, setFocused] = useState(false);
    const [active, setActive] = useState<ActiveState>(EMPTY_ACTIVE);
    const [urlAsk, setUrlAsk] = useState<{ requestId: string; label: string } | null>(null);
    const session = useRef<EditorSession | null>(null);
    const loadedNote = useRef<CombinedNote | null>(null);
    const lastInputAt = useRef(0);
    const flushWaiters = useRef(new Map<string, () => void>());
    const flushSeq = useRef(0);
    const notesRef = useRef(notes);
    notesRef.current = notes;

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

    useImperativeHandle(ref, () => ({ flush, blur: () => send({ type: "blur" }) }), [flush, send]);

    const load = useCallback(
      (n: CombinedNote, focus: boolean) => {
        session.current = new EditorSession(n.id, n.content ?? "");
        loadedNote.current = n;
        setActive(EMPTY_ACTIVE);
        send({
          type: "load",
          noteId: n.id,
          markdown: n.content ?? "",
          contentFormat: n.contentFormat === "html" ? "html" : "markdown",
          readOnly: false,
          placeholder: "Start writing…",
          focus,
        });
      },
      [send],
    );

    // Load the note when it changes (flushing the previous one first).
    const noteId = note?.id ?? null;
    useEffect(() => {
      if (!ready) return;
      const prev = loadedNote.current;
      const fresh = noteId ? notesRef.current.getNote(noteId) : null;
      void (async () => {
        if (prev && prev.id !== noteId) await flush();
        if (fresh) load(fresh, focusOnOpen);
        else {
          // Nothing to show (signed out, deleted elsewhere): clear the editor
          // rather than leave another note's text on screen.
          loadedNote.current = null;
          session.current = null;
          send({ type: "load", noteId: "", markdown: "", contentFormat: "markdown", readOnly: true, placeholder: "", focus: false });
        }
      })();
      notesRef.current.setForegroundNote(fresh);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [noteId, ready]);

    // Foreground note: off while the app is in the background (replays use background writes).
    useEffect(() => {
      const sub = AppState.addEventListener("change", (s) => {
        if (s === "active") {
          notesRef.current.setForegroundNote(loadedNote.current);
        } else {
          // Flush first, then the provider sends the outbox.
          void flush().then(() => notesRef.current.flushOutbox());
          notesRef.current.setForegroundNote(null);
        }
      });
      return () => sub.remove();
    }, [flush]);

    useEffect(() => () => notesRef.current.setForegroundNote(null), []);

    // A newer server copy of the open note.
    useEffect(
      () =>
        notes.onRemoteNote((remote) => {
          const cur = loadedNote.current;
          if (!cur || remote.id !== cur.id) return;
          if (notesRef.current.syncState(remote) !== "synced") return;
          if (Date.now() - lastInputAt.current < TYPING_QUIET_MS) return;
          if ((remote.content ?? "") === (cur.content ?? "")) return;
          load(remote, false);
        }),
      [notes, load],
    );

    // Theme (and the first paint's background, before the bundle runs).
    const themeMsg = useMemo(() => editorTheme(theme, 120), [theme]);
    useEffect(() => {
      if (ready) send({ type: "theme", theme: themeMsg });
    }, [ready, themeMsg, send]);
    const beforeContent = useMemo(
      () => `window.__jnTheme = ${JSON.stringify(themeMsg)}; true;`,
      // Only the first paint uses this; later changes go as `theme` messages.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [webKey],
    );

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
            return;
          case "inputSeen":
            if (s?.noteId === m.noteId) {
              s.inputSeen();
              lastInputAt.current = Date.now();
            }
            return;
          case "change": {
            if (!s || s.noteId !== m.noteId) return;
            const outcome = s.change(m.markdown);
            if (outcome !== "persist") return;
            const n = loadedNote.current;
            if (!n) return;
            if (notesRef.current.edit(n, m.markdown)) loadedNote.current = { ...n, content: m.markdown };
            return;
          }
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
            onFocusChange?.(false);
            return;
          case "askUrl":
            setUrlAsk({ requestId: m.requestId, label: m.label });
            return;
          case "error":
            console.warn("[editor]", m.message);
            return;
        }
      },
      [onFocusChange],
    );

    // The renderer died: remount and reload the note from SQLite.
    const onRendererGone = useCallback(() => {
      setReady(false);
      loadedNote.current = null;
      setWebKey((k) => k + 1);
    }, []);

    const onCommand = useCallback(
      (command: FormatCommand) => {
        const n = loadedNote.current;
        if (n) send({ type: "command", noteId: n.id, command });
      },
      [send],
    );

    return (
      <KeyboardAvoidingView behavior="padding" style={styles.fill} keyboardVerticalOffset={0}>
        <View style={[styles.fill, { backgroundColor: theme.colors.canvas }]}>
          <WebView
            key={webKey}
            ref={web}
            source={{ html: EDITOR_HTML, baseUrl: "https://editor.justnoted.invalid/" }}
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
        </View>
        {focused ? (
          <FormatBar
            active={active}
            onCommand={onCommand}
            onDismissKeyboard={() => {
              send({ type: "blur" });
              Keyboard.dismiss();
            }}
          />
        ) : null}
        <UrlPrompt
          label={urlAsk?.label ?? null}
          onDone={(url) => {
            if (urlAsk) send({ type: "url", requestId: urlAsk.requestId, url });
            setUrlAsk(null);
          }}
        />
      </KeyboardAvoidingView>
    );
  },
);

const styles = StyleSheet.create({ fill: { flex: 1 } });
