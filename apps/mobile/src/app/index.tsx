// The main screen: the open note in the editor, with the two-stage drawer over
// it (navigation/drawer.tsx).
import type { CombinedNote } from "@justnoted/core";
import { IconDots, IconMenu2, IconMessageCircle, IconPin, IconPinFilled, IconPlus } from "@/components/icons";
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
import { useSharedNotes } from "@/collab/shared-notes";
import { accessLabel, sharedNoteAsCombined } from "@/collab/shared-rules";
import { useCollabFor, useMe } from "@/collab/use-collab";
import { usePresence } from "@/collab/presence";
import { PresenceStack } from "@/components/presence-stack";
import { SharedNoteMenu } from "@/components/shared-note-menu";
import type { CollabStatus } from "@/editor/note-editor";
import { ChatSheet } from "@/components/chat-sheet";
import { useChatBadge } from "@/collab/chat";

export default function Main() {
  const notes = useNotes();
  const shared = useSharedNotes();
  const [panel, setPanel] = useState<PanelId>("notes");
  const [notebookId, setNotebookId] = useState<NotebookFilter>(null);
  const [focusNew, setFocusNew] = useState(false);
  const editor = useRef<NoteEditorHandle>(null);

  const active = notes.activeNoteId ? notes.getNote(notes.activeNoteId) : null;

  // Nothing ever opened in this space (first launch): open the first note.
  // A last note that has since been deleted is NOT replaced by another one:
  // the empty state says how to pick or make one (reopen where I left off).
  useEffect(() => {
    // "Start fresh" (Settings › When I open JustNoted): nothing until the user picks.
    if (notes.activeNoteId || notes.loading || notes.switchingTo || notes.startedFresh) return;
    const first = firstNoteToOpen(notes.notes, notes.signedIn, notes.accountLoading);
    if (first) notes.setActiveNoteId(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.activeNoteId, notes.loading, notes.notes.length, notes.accountLoading, notes.switchingTo, notes.startedFresh]);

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
    shared.close();
    notes.setActiveNoteId(id);
  }, [notes, shared]);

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
            shared.close();
            notes.setActiveNoteId(n.id);
          }}
          onOpenShared={(shortcode) => {
            setFocusNew(false);
            shared.open(shortcode);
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
  onOpenShared: (shortcode: string) => void;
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
  onOpenShared: (shortcode: string) => void;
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
  if (props.panel === "shared") {
    return (
      <SharedPanel
        onOpen={(shortcode) => {
          props.onOpenShared(shortcode);
          drawer.close();
        }}
      />
    );
  }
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
  const shared = useSharedNotes();
  const drawer = useDrawer();
  const theme = useTheme();
  const s = styles(theme);
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState(note?.title ?? "");
  const [menuOpen, setMenuOpen] = useState(false);
  const editingTitle = useRef(false);
  const [collabStatus, setCollabStatus] = useState<CollabStatus>("off");
  const lastInput = useRef(0);

  // A note shared with me is open instead of one of mine.
  const sharedOpen = !!shared.active;
  const sharedNote = sharedOpen ? shared.note : null;
  const editorNote = sharedOpen ? (sharedNote ? sharedNoteAsCombined(sharedNote) : null) : note;
  const collab = useCollabFor(
    sharedOpen ? null : note,
    sharedNote && shared.active ? { noteId: sharedNote.id, shortcode: shared.active, canEdit: sharedNote.canEdit } : null,
  );
  const me = useMe(notes.accountId);
  // Who's in the note (the web's presence): a shared note, or my note while it's collaborative.
  const presenceNoteId = sharedNote ? sharedNote.id : collab ? collab.config.roomKey : null;
  const presence = usePresence(presenceNoteId, notes.accountId, me, () => lastInput.current);
  // Chat (the web's): a note shared with me, or my note once it's shared with someone.
  const [chatOpen, setChatOpen] = useState(false);
  const chatNoteId = sharedNote ? sharedNote.id : note?.source === "supabase" ? note.id : null;
  const chat = useChatBadge(notes.accountId, chatNoteId, chatOpen, notes.online);
  useEffect(() => setChatOpen(false), [chatNoteId]);
  const chatButton =
    chat.available && chatNoteId ? (
      <Pressable
        onPress={() => (haptics.tap(), setChatOpen(true))}
        accessibilityRole="button"
        accessibilityLabel={chat.unread ? `Chat, ${chat.unread} unread` : "Chat"}
        hitSlop={8}
        style={s.iconBtn}
      >
        <IconMessageCircle size={20} color={theme.colors.ink3} strokeWidth={1.8} />
        {chat.unread > 0 ? (
          <View style={s.badge}>
            <Text style={s.badgeText}>{chat.unread > 99 ? "99+" : chat.unread}</Text>
          </View>
        ) : null}
      </Pressable>
    ) : null;

  useEffect(() => {
    if (!editingTitle.current) setTitle(note?.title ?? "");
  }, [note?.id, note?.title]);

  const saveTitle = () => {
    editingTitle.current = false;
    if (!note) return;
    const t = title.trim() || "Untitled";
    if (t !== note.title) notes.setFields(note, { title: t });
    if (t !== title) editorRef.current?.renamed(note.id, t);
    setTitle(t);
  };

  const menuButton = (
    <Pressable onPress={() => drawer.open(1)} accessibilityRole="button" accessibilityLabel="Open menu" hitSlop={8} style={s.iconBtn}>
      <IconMenu2 size={24} color={theme.colors.ink2} strokeWidth={1.8} />
    </Pressable>
  );

  const collabLine =
    collabStatus === "connecting"
      ? "Connecting…"
      : collabStatus === "unavailable"
        ? notes.online
          ? "Can't reach the shared note: retrying"
          : "Offline: your edits merge when you're back online"
        : collabStatus === "ready"
          ? notes.online
            ? "Live"
            : "Offline: your edits merge when you're back online"
          : null;

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <HeaderGesture>
        <View style={s.header}>
          {menuButton}
          <BackendBadge />
          {sharedOpen ? (
            <Text style={[s.title, !sharedNote && s.titleEmpty]} numberOfLines={1} accessibilityRole="header">
              {sharedNote ? sharedNote.title || "Untitled" : "Shared note"}
            </Text>
          ) : note ? (
            <TextInput
              value={title}
              onChangeText={(t) => {
                setTitle(t);
                // Live: the others in a collaborative note see it as it's typed.
                editorRef.current?.renamed(note.id, t);
              }}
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
          <PresenceStack users={presence} />
          {chatButton}
          {sharedOpen ? (
            sharedNote ? (
              <Pressable onPress={() => setMenuOpen(true)} accessibilityRole="button" accessibilityLabel="More actions" hitSlop={8} style={s.iconBtn}>
                <IconDots size={20} color={theme.colors.ink3} />
              </Pressable>
            ) : null
          ) : note ? (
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
      {sharedNote ? (
        <View style={s.subHeader} accessibilityLiveRegion="polite">
          <Text style={s.subText} numberOfLines={1}>
            Shared by {sharedNote.authorUsername === "Anonymous" ? "someone" : `@${sharedNote.authorUsername}`} · {accessLabel(sharedNote.canEdit)}
            {collabLine ? ` · ${collabLine}` : ""}
          </Text>
          {sharedNote.editBlockedByOwnerPlan ? <Text style={s.subText}>Editing is paused: the owner's plan doesn't include editing together.</Text> : null}
        </View>
      ) : !sharedOpen && note && collab && collabLine ? (
        <View style={s.subHeader} accessibilityLiveRegion="polite">
          <Text style={s.subText} numberOfLines={1}>
            Shared for editing · {collabLine}
          </Text>
        </View>
      ) : null}
      {!sharedOpen && note ? <NoteMenu note={note} visible={menuOpen} onClose={() => setMenuOpen(false)} /> : null}
      {notes.accountId && chatNoteId && chat.available ? (
        <ChatSheet visible={chatOpen} onClose={() => (setChatOpen(false), chat.refresh())} accountId={notes.accountId} noteId={chatNoteId} liveNote={collabStatus === "ready"} />
      ) : null}
      {sharedOpen && sharedNote && shared.active ? (
        <SharedNoteMenu shortcode={shared.active} note={sharedNote} visible={menuOpen} onClose={() => setMenuOpen(false)} />
      ) : null}
      {notes.switchingTo ? (
        <View style={[StyleSheet.absoluteFill, s.loading, { zIndex: 10 }]} accessibilityLabel={`Switching to ${notes.switchingTo}`} accessibilityLiveRegion="polite">
          <ActivityIndicator color={theme.colors.accentText} />
          <Text style={s.emptyText}>Switching to {notes.switchingTo}…</Text>
        </View>
      ) : null}
      {sharedOpen && !sharedNote ? (
        <View style={s.empty}>
          {shared.status === "loading" ? <ActivityIndicator color={theme.colors.accentText} /> : null}
          <Text style={[s.emptyText, { textAlign: "center" }]}>{shared.status === "loading" ? "Opening the shared note…" : (shared.message ?? "This note can't be opened.")}</Text>
          {shared.status !== "loading" ? (
            <Pressable onPress={() => (shared.close(), onShowNotes())} style={s.emptyBtn} accessibilityRole="button">
              <Text style={s.emptyBtnText}>Back to my notes</Text>
            </Pressable>
          ) : null}
        </View>
      ) : editorNote || notes.loading ? (
        <View style={{ flex: 1 }}>
          <NoteEditor
            ref={editorRef}
            note={editorNote}
            focusOnOpen={focusOnOpen && !sharedOpen}
            adapter={sharedOpen ? (shared.adapter ?? undefined) : undefined}
            collab={collab}
            onCollabStatus={setCollabStatus}
            onUserInput={() => (lastInput.current = Date.now())}
            onRemoteTitle={(noteId, t) => {
              // Someone else in the room renamed it (they save it; the list follows through the server).
              if (sharedOpen) {
                if (shared.active && sharedNote?.id === noteId) shared.remoteTitle(shared.active, t);
              } else if (note?.id === noteId) setTitle(t);
            }}
          />
          {!sharedOpen && (notes.loading || (notes.accountLoading && !note)) ? (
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

/**
 * "Select a note from the [☰] notes panel, or [+] create a new one." Both icons
 * are buttons. Centred in the space between the header and the bottom of the
 * screen (above the navigation bar), and a rightward swipe on it opens the
 * drawer, as on a note.
 */
function NoNoteOpen({ onOpenNotes, onNewNote }: { onOpenNotes: () => void; onNewNote: () => void }) {
  const theme = useTheme();
  const s = styles(theme);
  const drawer = useDrawer();
  const insets = useSafeAreaInsets();
  const body = (
    <View style={[s.empty, { paddingBottom: insets.bottom }]} collapsable={false} testID="no-note-open">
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
  if (!drawer.openGestures) return body;
  return <GestureDetector gesture={drawer.openGestures.content}>{body}</GestureDetector>;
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
    badge: { position: "absolute", top: 2, right: 0, minWidth: 16, height: 16, paddingHorizontal: 3, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentFill },
    badgeText: { color: colors.accentOnFill, fontSize: 10, fontWeight: "700" },
    title: { flex: 1, color: colors.ink, fontSize: type.title, fontWeight: "600", paddingHorizontal: space.xs, paddingVertical: 6 },
    titleEmpty: { color: colors.ink3 },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, paddingHorizontal: space.xl },
    emptyLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", rowGap: space.sm },
    inlineBtn: { padding: 4, borderRadius: radius.sm, backgroundColor: colors.accentTint },
    loading: { alignItems: "center", justifyContent: "center", gap: space.sm, backgroundColor: colors.canvas },
    emptyText: { color: colors.ink4, fontSize: type.body },
    subHeader: { paddingHorizontal: space.lg, paddingVertical: 6, backgroundColor: colors.accentTint, gap: 2 },
    subText: { color: colors.accentText, fontSize: type.meta },
    emptyBtn: { backgroundColor: colors.accentFill, paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.md },
    emptyBtnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
