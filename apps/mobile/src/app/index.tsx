// The main screen: the open note in the editor, with the two-stage drawer over
// it (navigation/drawer.tsx).
import type { CombinedNote } from "@justnoted/core";
import { IconDots, IconMenu2, IconPin, IconPinFilled, IconPlus } from "@/components/icons";
import * as haptics from "@/lib/haptics";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackendBadge } from "@/components/backend-badge";
import { SyncStatusButton } from "@/components/sync-status";
import { NoteMenu } from "@/components/note-menu";
import { NoteEditor, type NoteEditorHandle } from "@/editor/note-editor";
import { TwoStageDrawer, useDrawer } from "@/navigation/drawer";
import { NotebooksPanel, NotesPanel, SharedPanel, TrashButton, type NotebookFilter } from "@/navigation/panels";
import { Rail, type PanelId } from "@/navigation/rail";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { router } from "expo-router";
import { firstNoteToOpen } from "@/sync/account-place";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";

export default function Main() {
  const notes = useNotes();
  const [panel, setPanel] = useState<PanelId>("notes");
  const [notebookId, setNotebookId] = useState<NotebookFilter>(null);
  const [focusNew, setFocusNew] = useState(false);
  const editor = useRef<NoteEditorHandle>(null);

  const active = notes.activeNoteId ? notes.getNote(notes.activeNoteId) : null;

  // Nothing ever opened in this space (first launch): open the first note.
  // A last note that has since been deleted is NOT replaced by another one:
  // the empty state says how to pick or make one (reopen where I left off).
  useEffect(() => {
    if (notes.activeNoteId || notes.loading || notes.switchingTo) return;
    const first = firstNoteToOpen(notes.notes, notes.signedIn, notes.accountLoading);
    if (first) notes.setActiveNoteId(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.activeNoteId, notes.loading, notes.notes.length, notes.accountLoading, notes.switchingTo]);

  // Another account: its own place, so no notebook filter carried over.
  useEffect(() => {
    setNotebookId(null);
  }, [notes.accountId]);

  // First launch without an account: say once, plainly, where notes live.
  useEffect(() => {
    if (notes.signedIn || notes.getFlag("localNotice")) return;
    notes.setFlag("localNotice");
    showAlert("Your notes stay on this phone", LOCAL_NOTES_NOTICE, [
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
    showAlert(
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
      <EditorScreen note={active} editorRef={editor} focusOnOpen={focusNew} onNewNote={newNote} onShowNotes={() => setPanel("notes")} />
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
  onShowNotes,
}: {
  note: CombinedNote | null;
  editorRef: React.RefObject<NoteEditorHandle | null>;
  focusOnOpen: boolean;
  onNewNote: () => void;
  onShowNotes: () => void;
}) {
  const notes = useNotes();
  const drawer = useDrawer();
  const theme = useTheme();
  const s = styles(theme);
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState(note?.title ?? "");
  const [menuOpen, setMenuOpen] = useState(false);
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
              <SyncStatusButton note={note} />
              <Pressable
                onPress={() => {
                  haptics.tap();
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
                onPress={() => setMenuOpen(true)}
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
      {note ? <NoteMenu note={note} visible={menuOpen} onClose={() => setMenuOpen(false)} /> : null}
      {notes.switchingTo ? (
        <View style={[StyleSheet.absoluteFill, s.loading, { zIndex: 10 }]} accessibilityLabel={`Switching to ${notes.switchingTo}`} accessibilityLiveRegion="polite">
          <ActivityIndicator color={theme.colors.accentText} />
          <Text style={s.emptyText}>Switching to {notes.switchingTo}…</Text>
        </View>
      ) : null}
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
        <NoNoteOpen
          onOpenNotes={() => {
            onShowNotes();
            drawer.open(1);
          }}
          onNewNote={onNewNote}
        />
      )}
    </View>
  );
}

/** "Select a note from the [☰] notes panel, or [+] create a new one." Both icons are buttons. */
function NoNoteOpen({ onOpenNotes, onNewNote }: { onOpenNotes: () => void; onNewNote: () => void }) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <View style={s.empty}>
      <View style={s.emptyLine}>
        <Text style={s.emptyText}>Select a note from the </Text>
        <Pressable onPress={onOpenNotes} accessibilityRole="button" accessibilityLabel="Open the notes panel" hitSlop={10} style={s.inlineBtn}>
          <IconMenu2 size={18} color={theme.colors.accentText} strokeWidth={2} />
        </Pressable>
        <Text style={s.emptyText}> notes panel, or </Text>
        <Pressable onPress={onNewNote} accessibilityRole="button" accessibilityLabel="Create a new note" hitSlop={10} style={s.inlineBtn}>
          <IconPlus size={18} color={theme.colors.accentText} strokeWidth={2} />
        </Pressable>
        <Text style={s.emptyText}> create a new one.</Text>
      </View>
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
    empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, paddingHorizontal: space.xl },
    emptyLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", rowGap: space.sm },
    inlineBtn: { padding: 4, borderRadius: radius.sm, backgroundColor: colors.accentTint },
    loading: { alignItems: "center", justifyContent: "center", gap: space.sm, backgroundColor: colors.canvas },
    emptyText: { color: colors.ink4, fontSize: type.body },
    emptyBtn: { backgroundColor: colors.accentFill, paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.md },
    emptyBtnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
