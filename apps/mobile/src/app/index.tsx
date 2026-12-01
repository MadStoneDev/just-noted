// The main screen: the open note in the editor, with the two-stage drawer over
// it (navigation/drawer.tsx).
import type { CombinedNote } from "@justnoted/core";
import { IconAlertTriangle, IconCloudUpload, IconDots, IconMenu2, IconPin, IconPinFilled } from "@/components/icons";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackendBadge } from "@/components/backend-badge";
import { NoteEditor, type NoteEditorHandle } from "@/editor/note-editor";
import { TwoStageDrawer, useDrawer } from "@/navigation/drawer";
import { NotebooksPanel, NotesPanel, noteActions, SharedPanel, TrashButton, type NotebookFilter } from "@/navigation/panels";
import { Rail, type PanelId } from "@/navigation/rail";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { router } from "expo-router";
import { useTheme, type Theme } from "@/theme";

export default function Main() {
  const notes = useNotes();
  const [panel, setPanel] = useState<PanelId>("notes");
  const [notebookId, setNotebookId] = useState<NotebookFilter>(null);
  const [focusNew, setFocusNew] = useState(false);
  const editor = useRef<NoteEditorHandle>(null);

  const active = notes.activeNoteId ? notes.getNote(notes.activeNoteId) : null;

  // Nothing open (first launch, or the open note was deleted): open the first note.
  useEffect(() => {
    if (!active && !notes.loading && notes.notes.length > 0) notes.setActiveNoteId(notes.notes[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, notes.loading, notes.notes.length]);

  // First launch without an account: say once, plainly, where notes live.
  useEffect(() => {
    if (notes.signedIn || notes.getFlag("localNotice")) return;
    notes.setFlag("localNotice");
    Alert.alert("Your notes stay on this phone", LOCAL_NOTES_NOTICE, [
      { text: "OK", style: "cancel" },
      { text: "Sign in", onPress: () => router.push("/sign-in") },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Right after signing in: offer to move this phone's local notes into the
  // account (once per account). Done on the phone, so it works offline too.
  useEffect(() => {
    const acct = notes.accountId;
    if (!acct || notes.localCount === 0 || notes.getFlag(`moveOffered:${acct}`)) return;
    notes.setFlag(`moveOffered:${acct}`);
    const n = notes.localCount;
    Alert.alert(
      "Move your notes into your account?",
      `${n} ${n === 1 ? "note is" : "notes are"} saved only on this phone. Moved notes sync to your account and are backed up.`,
      [
        { text: "Keep on this phone", style: "cancel" },
        { text: "Move", onPress: () => notes.moveLocalToAccount() },
      ],
    );
  }, [notes.accountId, notes.localCount, notes]);

  const newNote = useCallback(() => {
    const id = notes.newNote();
    setFocusNew(true);
    notes.setActiveNoteId(id);
  }, [notes]);

  return (
    <TwoStageDrawer
      // Opening the drawer (swipe or button) blurs the editor: keyboard down,
      // selection cleared, so its Cut/Copy menu never shows over the drawer.
      onOpenStart={() => editor.current?.blur()}
      rail={<RailContainer panel={panel} setPanel={setPanel} onNewNote={newNote} />}
      panel={
        <PanelContainer
          panel={panel}
          notebookId={notebookId}
          setNotebookId={setNotebookId}
          setPanel={setPanel}
          onOpen={(n) => {
            setFocusNew(false);
            notes.setActiveNoteId(n.id);
          }}
          onNewNote={newNote}
        />
      }
    >
      <EditorScreen note={active} editorRef={editor} focusOnOpen={focusNew} onNewNote={newNote} />
    </TwoStageDrawer>
  );
}

function RailContainer({ panel, setPanel, onNewNote }: { panel: PanelId; setPanel: (p: PanelId) => void; onNewNote: () => void }) {
  const drawer = useDrawer();
  return (
    <Rail
      panel={panel}
      // Switching panel keeps the rail open (stage 2): the new panel shows beside it.
      onPanel={setPanel}
      onNewNote={() => {
        onNewNote();
        drawer.close();
      }}
      onNavigate={drawer.close}
    />
  );
}

function PanelContainer(props: {
  panel: PanelId;
  notebookId: NotebookFilter;
  setNotebookId: (id: NotebookFilter) => void;
  setPanel: (p: PanelId) => void;
  onOpen: (n: CombinedNote) => void;
  onNewNote: () => void;
}) {
  const drawer = useDrawer();
  // The sticky Trash button (accounts) ends the Notes and Shared panels; the
  // Notebooks panel ends with + New Notebook and the private toggle instead.
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        <ActivePanel {...props} />
      </View>
      {props.panel !== "notebooks" ? <TrashButton onPress={drawer.close} /> : null}
    </View>
  );
}

function ActivePanel(props: {
  panel: PanelId;
  notebookId: NotebookFilter;
  setNotebookId: (id: NotebookFilter) => void;
  setPanel: (p: PanelId) => void;
  onOpen: (n: CombinedNote) => void;
  onNewNote: () => void;
}) {
  const drawer = useDrawer();
  if (props.panel === "notebooks") {
    return (
      <NotebooksPanel
        current={props.notebookId}
        onPick={(id) => {
          props.setNotebookId(id);
          props.setPanel("notes");
        }}
      />
    );
  }
  if (props.panel === "shared") return <SharedPanel />;
  return (
    <NotesPanel
      notebookId={props.notebookId}
      onClearNotebook={() => props.setNotebookId(null)}
      onOpen={(n) => {
        props.onOpen(n);
        drawer.close();
      }}
      onNewNote={() => {
        props.onNewNote();
        drawer.close();
      }}
    />
  );
}

// The header takes part in the drawer's opening swipe too (rightward, from anywhere).
function HeaderGesture({ children }: { children: React.ReactNode }) {
  const drawer = useDrawer();
  if (!drawer.openGestures) return <>{children}</>;
  return <GestureDetector gesture={drawer.openGestures.header}>{children}</GestureDetector>;
}

function EditorScreen({
  note,
  editorRef,
  focusOnOpen,
  onNewNote,
}: {
  note: CombinedNote | null;
  editorRef: React.RefObject<NoteEditorHandle | null>;
  focusOnOpen: boolean;
  onNewNote: () => void;
}) {
  const notes = useNotes();
  const drawer = useDrawer();
  const theme = useTheme();
  const s = styles(theme);
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState(note?.title ?? "");
  const editingTitle = useRef(false);

  useEffect(() => {
    if (!editingTitle.current) setTitle(note?.title ?? "");
  }, [note?.id, note?.title]);

  const saveTitle = () => {
    editingTitle.current = false;
    if (!note) return;
    const t = title.trim() || "Untitled";
    if (t !== note.title) notes.setFields(note, { title: t });
    setTitle(t);
  };

  const state = note ? notes.syncState(note) : "synced";

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <HeaderGesture>
        <View style={s.header}>
          <Pressable
            onPress={() => drawer.open(1)}
            accessibilityRole="button"
            accessibilityLabel="Open menu"
            hitSlop={8}
            style={s.iconBtn}
          >
            <IconMenu2 size={24} color={theme.colors.ink2} strokeWidth={1.8} />
          </Pressable>
          <BackendBadge />
          {note ? (
            <TextInput
              value={title}
              onChangeText={setTitle}
              onFocus={() => (editingTitle.current = true)}
              onBlur={saveTitle}
              onSubmitEditing={saveTitle}
              returnKeyType="done"
              style={s.title}
              placeholder="Untitled"
              placeholderTextColor={theme.colors.ink5}
              accessibilityLabel="Note title"
              maxLength={500}
            />
          ) : (
            <Text style={[s.title, s.titleEmpty]}>JustNoted</Text>
          )}
          {note ? (
            <>
              {state !== "synced" ? (
                <Pressable
                  onPress={() =>
                    Alert.alert(
                      state === "problem" ? "Sync problem" : "Waiting to sync",
                      state === "problem"
                        ? "This note hasn't reached the server after several tries. It's safe on this phone and keeps retrying."
                        : !notes.online
                        ? "Saved on this phone. You're offline; it syncs as soon as there's a connection."
                        : notes.serverNotReady
                        ? "Saved on this phone. The server doesn't accept app sync yet; this goes up automatically once it does."
                        : "Saved on this phone. It syncs in a moment.",
                      [
                        { text: "OK", style: "cancel" },
                        ...(notes.online ? [{ text: "Retry now", onPress: () => void notes.retrySync() }] : []),
                      ],
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={state === "problem" ? "Sync problem" : "Waiting to sync"}
                  hitSlop={8}
                  style={s.iconBtn}
                >
                  {state === "problem" ? (
                    <IconAlertTriangle size={20} color={theme.colors.warn} />
                  ) : (
                    <IconCloudUpload size={20} color={theme.colors.ink5} />
                  )}
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  notes.setFields(note, { isPinned: !note.isPinned });
                }}
                accessibilityRole="button"
                accessibilityLabel={note.isPinned ? "Unpin" : "Pin"}
                accessibilityState={{ selected: note.isPinned }}
                hitSlop={8}
                style={s.iconBtn}
              >
                {note.isPinned ? (
                  <IconPinFilled size={20} color={theme.colors.accentText} />
                ) : (
                  <IconPin size={20} color={theme.colors.ink3} strokeWidth={1.8} />
                )}
              </Pressable>
              <Pressable
                onPress={() => noteActions(notes, note)}
                accessibilityRole="button"
                accessibilityLabel="More actions"
                hitSlop={8}
                style={s.iconBtn}
              >
                <IconDots size={20} color={theme.colors.ink3} />
              </Pressable>
            </>
          ) : null}
        </View>
      </HeaderGesture>
      {note || notes.loading ? (
        <View style={{ flex: 1 }}>
          <NoteEditor ref={editorRef} note={note} focusOnOpen={focusOnOpen} />
          {notes.loading || (notes.accountLoading && !note) ? (
            <View style={[StyleSheet.absoluteFill, s.loading]} accessibilityLabel="Loading your notes">
              <ActivityIndicator color={theme.colors.accentText} />
              <Text style={s.emptyText}>Loading your notes…</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={s.empty}>
          <Text style={s.emptyText}>No note open.</Text>
          <Pressable onPress={onNewNote} style={s.emptyBtn} accessibilityRole="button">
            <Text style={s.emptyBtnText}>New note</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: space.sm,
      height: 52,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
      backgroundColor: colors.canvas,
    },
    iconBtn: { padding: space.sm },
    title: { flex: 1, color: colors.ink, fontSize: type.title, fontWeight: "600", paddingHorizontal: space.xs, paddingVertical: 6 },
    titleEmpty: { color: colors.ink3 },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg },
    loading: { alignItems: "center", justifyContent: "center", gap: space.sm, backgroundColor: colors.canvas },
    emptyText: { color: colors.ink4, fontSize: type.body },
    emptyBtn: { backgroundColor: colors.accentFill, paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.md },
    emptyBtnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
