// The main screen: the open note in the editor, with the two-stage drawer over
// it (navigation/drawer.tsx).
import type { CombinedNote } from "@justnoted/core";
import { IconDots, IconMenu2, IconMessageCircle, IconPlus, IconUsers } from "@/components/icons";
import * as haptics from "@/lib/haptics";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackendBadge } from "@/components/backend-badge";
import { LiveStatusSheet, SyncSheet } from "@/components/sync-status";
import { ShareSheet } from "@/components/share-sheet";
import { SharedDetailsSheet } from "@/components/shared-details-sheet";
import { DOT_CLOUD_GREEN } from "@/sync/sync-status";
import { liveDot, ownNoteHeader, peopleIcon, sharedNoteHeader, syncDotTone, type DotTone } from "@/editor/note-header";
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
import { useCollabFor, useMe, useOwnNoteShared } from "@/collab/use-collab";
import { usePresence } from "@/collab/presence";
import { PresenceStack } from "@/components/presence-stack";
import { SharedNoteMenu } from "@/components/shared-note-menu";
import type { CollabStatus } from "@/editor/note-editor";
import { ChatSheet } from "@/components/chat-sheet";
import { useChatBadge } from "@/collab/chat";
import { SpeakSheet } from "@/speak/speak-sheet";
import { useSpeakNoteOn } from "@/speak/speak-switch";
import { keepWhere, wordsToMarkdown, type SpokenFrom } from "@/speak/speak-rules";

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

  // Speak a note (PLAN.md §6): the mic buttons, when the server's switch is on.
  const speakOn = useSpeakNoteOn();
  // Where the words were said to go when the sheet opened; null: not speaking.
  const [speaking, setSpeaking] = useState<SpokenFrom | null>(null);
  const onSpeak = speakOn ? () => setSpeaking({ place: notes.accountId ? "account" : "phone", accountId: notes.accountId }) : null;
  const open = useCallback(
    (id: string) => {
      setFocusNew(false);
      shared.close();
      notes.setActiveNoteId(id);
    },
    [notes, shared],
  );
  const keepWords = useCallback(
    (text: string, from: SpokenFrom) => notes.newNote({ content: wordsToMarkdown(text), where: keepWhere(from, notes.accountId) }),
    [notes],
  );
  const wordsNotInserted = useCallback(
    (text: string, from: SpokenFrom) => {
      const id = keepWords(text, from);
      const where = keepWhere(from, notes.accountId) === "account" ? "a new private note in your account" : "a new note on this phone only";
      showAlert("Saved as a new note", `Your words couldn't go into the note, so they're in ${where}.`, [
        { text: "OK", style: "cancel" },
        { text: "Open it", onPress: () => open(id) },
      ]);
    },
    [keepWords, open, notes.accountId],
  );

  return (
    <TwoStageDrawer
      // Opening the drawer (swipe or button) blurs the editor: keyboard down,
      // selection cleared, so its Cut/Copy menu never shows over the drawer.
      onOpenStart={() => editor.current?.blur()}
      rail={<RailContainer panel={panel} setPanel={setPanel} onNewNote={newNote} onSpeak={onSpeak} />}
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
          onSpeak={onSpeak}
        />
      }
    >
      <EditorScreen note={active} editorRef={editor} focusOnOpen={focusNew} onNewNote={newNote} onShowNotes={() => setPanel("notes")} speakOn={speakOn} onWordsNotInserted={wordsNotInserted} />
      <SpeakNewNote from={speaking} enabled={speakOn} onClose={() => setSpeaking(null)} onWords={(text, from) => open(keepWords(text, from))} />
    </TwoStageDrawer>
  );
}

/** Speak a note: the words become a new note, which opens (no keyboard: they're there to be read). */
function SpeakNewNote({ from, enabled, onClose, onWords }: { from: SpokenFrom | null; enabled: boolean; onClose: () => void; onWords: (text: string, from: SpokenFrom) => void }) {
  const drawer = useDrawer();
  return (
    <SpeakSheet
      visible={!!from}
      enabled={enabled}
      audience={from?.place ?? "phone"}
      title="Speak a note"
      onClose={onClose}
      onWords={(text) => {
        if (from) onWords(text, from);
        drawer.close();
      }}
    />
  );
}

function RailContainer({ panel, setPanel, onNewNote, onSpeak }: { panel: PanelId; setPanel: (p: PanelId) => void; onNewNote: () => void; onSpeak: (() => void) | null }) {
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
      onSpeak={onSpeak}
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
  onSpeak: (() => void) | null;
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
  onSpeak: (() => void) | null;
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
      onSpeak={props.onSpeak}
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
  speakOn,
  onWordsNotInserted,
}: {
  note: CombinedNote | null;
  editorRef: React.RefObject<NoteEditorHandle | null>;
  focusOnOpen: boolean;
  onNewNote: () => void;
  onShowNotes: () => void;
  speakOn: boolean;
  onWordsNotInserted: (text: string, from: SpokenFrom) => void;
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

  // Renaming happens in the large title (in the editor page); the app saves it, as before.
  const titleDone = (noteId: string, typed: string) => {
    editingTitle.current = false;
    const n = notes.getNote(noteId);
    if (!n) return;
    const t = typed.trim() || "Untitled";
    if (t !== n.title) notes.setFields(n, { title: t });
    if (t !== typed) editorRef.current?.renamed(noteId, t);
    if (note?.id === noteId) setTitle(t);
  };

  const menuButton = (
    <Pressable onPress={() => drawer.open(1)} accessibilityRole="button" accessibilityLabel="Open menu" hitSlop={4} style={s.iconBtn}>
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

  // "edited just now" moves on by itself.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // ── The top of the note (drawn in the editor page) and the bar's copy ──
  const ownShared = useOwnNoteShared(sharedOpen ? null : note);
  const syncView = !sharedOpen && note ? notes.noteSync(note) : null;
  const live = sharedNote ? liveDot(collabStatus, notes.online) : null;
  const header =
    sharedOpen && sharedNote
      ? sharedNoteHeader({
          noteId: sharedNote.id,
          title: sharedNote.title,
          updatedAt: sharedNote.updated_at ?? sharedNote.created_at,
          banner: [
            `Shared by ${sharedNote.authorUsername === "Anonymous" ? "someone" : `@${sharedNote.authorUsername}`} · ${accessLabel(sharedNote.canEdit)}${collabLine ? ` · ${collabLine}` : ""}`,
            ...(sharedNote.editBlockedByOwnerPlan ? ["Editing is paused: the owner's plan doesn't include editing together."] : []),
          ],
          live,
          now,
        })
      : !sharedOpen && note
        ? ownNoteHeader({
            noteId: note.id,
            title,
            updatedAt: note.updatedAt,
            sync: syncView,
            bannerLine: collab && collabLine ? `Shared for editing · ${collabLine}` : null,
            now,
          })
        : null;
  const people = peopleIcon(sharedNote ? { mine: false, canEdit: sharedNote.canEdit } : !sharedOpen && note && (ownShared || collab) ? { mine: true, canEdit: true } : null);
  const barDot: { tone: DotTone; label: string } | null = syncView
    ? { tone: syncDotTone(syncView), label: `${syncView.label}. Sync status` }
    : live
      ? { tone: live.tone, label: `${live.label}. Sync status` }
      : null;
  const [syncOpen, setSyncOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const openStatus = () => (haptics.tap(), setSyncOpen(true));

  // The small title fades in once the large one has scrolled under the bar.
  const [collapsed, setCollapsed] = useState(false);
  const hasHeader = !!header;
  const showSmall = !hasHeader || collapsed;
  const reduceMotion = useReducedMotion();
  const fade = useSharedValue(showSmall ? 1 : 0);
  useEffect(() => {
    fade.value = reduceMotion ? (showSmall ? 1 : 0) : withTiming(showSmall ? 1 : 0, { duration: 180 });
  }, [showSmall, reduceMotion, fade]);
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const smallTitle = sharedOpen ? (sharedNote ? sharedNote.title || "Untitled" : "Shared note") : note ? title || "Untitled" : "JustNoted";
  const dotColor = (tone: DotTone) => (tone === "green" ? DOT_CLOUD_GREEN : tone === "amber" ? theme.colors.warn : theme.colors.ink5);

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <HeaderGesture>
        <View style={s.header}>
          {menuButton}
          <BackendBadge />
          {people ? (
            <Pressable
              onPress={() => (haptics.tap(), setShareOpen(true))}
              accessibilityRole="button"
              accessibilityLabel={people.label}
              hitSlop={4}
              style={s.iconBtn}
              testID="share-details"
            >
              <IconUsers size={20} color={people.tone === "accent" ? theme.colors.accentText : theme.colors.ink5} strokeWidth={1.8} />
            </Pressable>
          ) : null}
          <Animated.View
            style={[s.smallTitleRow, fadeStyle]}
            pointerEvents={showSmall ? "box-none" : "none"}
            importantForAccessibility={showSmall ? "auto" : "no-hide-descendants"}
            accessibilityElementsHidden={!showSmall}
          >
            <Text style={[s.title, !note && !sharedNote && s.titleEmpty]} numberOfLines={1} ellipsizeMode="tail" accessibilityRole="header">
              {smallTitle}
            </Text>
            {hasHeader && barDot ? (
              <Pressable onPress={openStatus} accessibilityRole="button" accessibilityLabel={barDot.label} hitSlop={{ left: 10, right: 10 }} style={s.dotBtn} testID="sync-status">
                <View style={[s.dot, { backgroundColor: dotColor(barDot.tone) }]} />
              </Pressable>
            ) : null}
          </Animated.View>
          <PresenceStack users={presence} />
          {chatButton}
          {(sharedOpen && sharedNote) || (!sharedOpen && note) ? (
            <Pressable onPress={() => setMenuOpen(true)} accessibilityRole="button" accessibilityLabel="More actions" hitSlop={4} style={s.iconBtn}>
              <IconDots size={20} color={theme.colors.ink3} />
            </Pressable>
          ) : null}
          <Animated.View pointerEvents="none" style={[s.hairline, hasHeader ? fadeStyle : null]} />
        </View>
      </HeaderGesture>
      {!sharedOpen && note ? <NoteMenu note={note} visible={menuOpen} onClose={() => setMenuOpen(false)} /> : null}
      {!sharedOpen && note ? <SyncSheet note={note} visible={syncOpen} onClose={() => setSyncOpen(false)} /> : null}
      {!sharedOpen && note && note.source === "supabase" ? <ShareSheet note={note} visible={shareOpen} onClose={() => setShareOpen(false)} /> : null}
      {sharedNote ? (
        <>
          <SharedDetailsSheet note={sharedNote} liveLine={collabLine} visible={shareOpen} onClose={() => setShareOpen(false)} />
          <LiveStatusSheet status={live} visible={syncOpen} onClose={() => setSyncOpen(false)} />
        </>
      ) : null}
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
            header={header}
            onTitleFocus={(noteId) => {
              if (!sharedOpen && note?.id === noteId) editingTitle.current = true;
            }}
            onTitleInput={(noteId, t) => {
              if (sharedOpen || note?.id !== noteId) return;
              setTitle(t);
              // Live: the others in a collaborative note see it as it's typed.
              editorRef.current?.renamed(noteId, t);
            }}
            onTitleDone={(noteId, t) => {
              if (!sharedOpen) titleDone(noteId, t);
            }}
            speakOn={speakOn}
            // Shared with anyone (their note or mine): they get the words too.
            spokenTo={sharedOpen || ownShared || collab ? "shared" : note?.source === "supabase" ? "account" : "phone"}
            onWordsNotInserted={onWordsNotInserted}
            onStatusTap={openStatus}
            onTitleCollapsed={setCollapsed}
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
      height: 52,
      paddingHorizontal: space.xs,
      backgroundColor: colors.canvas,
    },
    hairline: { position: "absolute", left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline },
    // Every touch target is at least 44 × 44.
    iconBtn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
    smallTitleRow: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: space.xs },
    dotBtn: { width: 24, height: 44, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    badge: { position: "absolute", top: 2, right: 0, minWidth: 16, height: 16, paddingHorizontal: 3, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentFill },
    badgeText: { color: colors.accentOnFill, fontSize: 10, fontWeight: "700" },
    title: { flexShrink: 1, color: colors.ink, fontSize: type.title, fontWeight: "600" },
    titleEmpty: { color: colors.ink3 },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, paddingHorizontal: space.xl },
    emptyLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", rowGap: space.sm },
    inlineBtn: { padding: 4, borderRadius: radius.sm, backgroundColor: colors.accentTint },
    loading: { alignItems: "center", justifyContent: "center", gap: space.sm, backgroundColor: colors.canvas },
    emptyText: { color: colors.ink4, fontSize: type.body },
    emptyBtn: { backgroundColor: colors.accentFill, paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.md },
    emptyBtnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
