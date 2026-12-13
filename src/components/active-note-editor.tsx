"use client";

import { readNoteScroll, writeNoteScroll } from "@/utils/note-scroll";
import React, { useCallback, useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { Shortcut } from "@/components/ui/shortcut";
import { useShortcut } from "@/utils/shortcut-label";
import { currentAccount, isSwitchBoot, ownNoteToRestore, readPlace, writePlace } from "@/utils/account-place";
import { bootOnOpen } from "@/utils/startup-pref";
import type { OnOpen } from "@justnoted/core";

import LazyTextBlock from "@/components/lazy-text-block";
import type { CollabEditorConfig, EditorFlush } from "@/components/editor/milkdown-editor";
import { createClient } from "@/utils/supabase/client";
import { sharingOperation } from "@/app/actions/sharing";
import { saveCollabDoc } from "@/app/actions/collabActions";
import { fetchCollabState } from "@/lib/collab-client";
import { colorForUser, usePresence } from "@/hooks/use-presence";
import { PresenceStack } from "@/components/presence-stack";
import { collabIdentity, type IdentityClient } from "@/lib/collab-identity";
import { exportNote, EXPORT_FORMATS } from "@/utils/export-note";
import { useNotesStore, useNotebooks, useNoteById } from "@/stores/notes-store";
import { useAutoSave, type SaveAttempt } from "@/hooks/use-auto-save";
import { saveNoteToLocal, getLocalNote } from "@/utils/notes-idb-cache";
import { decideEditorChange, localEditForReturn, shouldAdoptIncoming } from "@/utils/editor-save-decision";
import { decideNoteSwitch, readNoteSwitchContext } from "@/utils/note-switch-focus";
import { useNoteStatistics } from "@/hooks/use-note-statistics";
import { CombinedNote } from "@/types/combined-notes";
import { NotesOperations } from "@/hooks/use-notes-operations";
import {
  IconPin,
  IconTrash,
  IconDots,
  IconSquareRoundedPlus,
  IconLayoutColumns,
  IconHelp,
  IconHistory,
  IconNotebook,
  IconPrinter,
  IconSelector,
  IconFileImport,
  IconFileText,
  IconFileExport,
  IconMarkdown,
  IconFileOff,
  IconCheck,
  IconCloud,
  IconDeviceDesktop,
} from "@tabler/icons-react";
import { useToast } from "@/components/ui/toast";
import { readImportableFiles, IMPORT_ACCEPT } from "@/utils/import-file";
import { htmlToMarkdown } from "@/utils/html-to-markdown";
import {
  readWideDefault,
  readWideOverride,
  writeWideDefault,
  writeWideOverride,
  type WideLevel,
} from "@/utils/wide-view";
import { assignNoteToNotebook, createNotebook } from "@/app/actions/notebookActions";
import { DEFAULT_COVER_TYPE, DEFAULT_COVER_VALUE } from "@/lib/notebook-covers";
import { Modal, ConfirmModal } from "@/components/ds/modal";
import { CommandPalette, type CommandPage } from "@/components/ds/command-palette";
import { getSortedNotebookTree } from "@/utils/notebook-tree";
import { getCoverPreviewStyle } from "@/lib/notebook-covers";
import VersionHistoryPanel from "@/components/version-history-panel";
import ChatDrawer from "@/components/chat-drawer";
import { noteChatAvailable } from "@/app/actions/chatActions";
import {
  subscribeProblem,
  getPendingContentByNote,
  getQueuedCollabStates,
  replayQueuedFor,
  queueClock,
  dropUpdatesQueuedSince,
  enqueue,
  replayAsCopy,
  settleQueueWrites,
} from "@/utils/offline-queue";
import { peekHandoff, settleHandoff, subscribeNoteHandoffs, type LeaveHandoff } from "@/utils/leave-handoff";
import { decideTakeover } from "@/utils/takeover";
import { v4 as uuidv4 } from "uuid";
import {
  acquireNoteOwnership,
  registerEditorHandle,
  waitForNoSaveInFlight,
  editorHandleFor,
} from "@/utils/note-ownership";
import { baseAfterIncoming } from "@/utils/version-resolve";
import { sameNoteContent } from "@/utils/notes-utils";
import GoalSuggestionsModal from "@/components/goal-suggestions-modal";
import SplitToolbar, { SplitToolbarMobile } from "@/components/editor/split-toolbar";
import { saveVersion } from "@/app/actions/versionActions";
import NoteActionBar, { barButtonClass } from "@/components/note-view/note-action-bar";
import ShareNoteButton from "@/components/share-note-button";
import TagPicker from "@/components/tag-picker";
import NotePicker from "@/components/notes/note-picker";
import { TitleSync } from "@justnoted/editor-web/title-sync";
import { announceNoteTitle } from "@/utils/note-title-event";
import { holdKeysForSwap, replayHeldKeys } from "@/utils/swap-keys";

interface ActiveNoteEditorProps {
  userId: string;
  isAuthenticated: boolean;
  notesOperations: NotesOperations;
  registerNoteFlush: (noteId: string, flushFn: () => void) => void;
  unregisterNoteFlush: (noteId: string) => void;
}

export default function ActiveNoteEditor({
  userId,
  isAuthenticated,
  notesOperations,
  registerNoteFlush,
  unregisterNoteFlush,
}: ActiveNoteEditorProps) {
  const activeNoteId = useNotesStore((s) => s.activeNoteId);
  const setActiveNoteId = useNotesStore((s) => s.setActiveNoteId);
  const isLoading = useNotesStore((s) => s.isLoading);
  const [splitNoteId, setSplitNoteId] = useState<string | null>(null);

  // Id-scoped subscriptions (B8/D13): resolve the open (and split) note by id so
  // this shell repaints only when the ACTIVE note's object changes — not when any
  // other note updates (realtime, a background poll, typing in a different tab).
  // The list itself is reached non-reactively through getState(); `noteCount` is
  // the only whole-list signal we still need to react to, and it changes rarely.
  // A deleted note (tombstone, kept in the list until the server confirms) is
  // never shown: the editor closes the moment it's deleted.
  const activeRaw = useNoteById(activeNoteId);
  const splitRaw = useNoteById(splitNoteId);
  const note = activeRaw && !activeRaw.deletedAt ? activeRaw : null;
  const splitNote = splitRaw && !splitRaw.deletedAt ? splitRaw : null;
  const noteCount = useNotesStore((s) => s.notes.length);

  // Auto-select: restore this account's last opened note, or pick the most
  // recent — live notes only (picking a tombstone re-opened a note right after
  // it was deleted). Per account (utils/account-place). Right after an account
  // switch it waits for the new account's notes, and there is no "most recent"
  // fallback: a remembered note that's gone (or none remembered) leaves no note
  // open, with the standard Notes panel.
  const hasServerSynced = useNotesStore((s) => s.hasServerSynced);
  const [account, setAccount] = useState<string | null>(null);
  // "When I open JustNoted" (Settings › Appearance), read once per page load.
  const [onOpen, setOnOpen] = useState<OnOpen | null>(null);
  useEffect(() => {
    let alive = true;
    currentAccount().then(async (a) => {
      const pref = await bootOnOpen(a);
      if (!alive) return;
      setOnOpen(pref);
      setAccount(a);
    });
    return () => {
      alive = false;
    };
  }, []);
  const switchRestoreDone = useRef(false);
  // "Start fresh" keeps the page load empty until a note is opened; a note
  // closed after that (deleted, say) is replaced as before.
  const openedOnce = useRef(false);
  useEffect(() => {
    if (activeNoteId) openedOnce.current = true;
  }, [activeNoteId]);
  useEffect(() => {
    if (activeNoteId || !account || !onOpen) return;
    if (onOpen === "fresh" && !openedOnce.current) return;
    const afterSwitch = isSwitchBoot();
    if (afterSwitch ? !hasServerSynced : noteCount === 0) return;

    const place = readPlace(account);
    const liveIds = useNotesStore
      .getState()
      .notes.filter((n) => !n.deletedAt)
      .map((n) => n.id);
    const pick = ownNoteToRestore(place, liveIds, afterSwitch);
    if (afterSwitch && !switchRestoreDone.current) {
      switchRestoreDone.current = true;
      // The remembered note is gone: back to the standard Notes panel.
      if (!pick && place.noteId && !place.shared) window.dispatchEvent(new Event("justnoted:show-notes"));
    }
    if (pick) setActiveNoteId(pick);
  }, [activeNoteId, noteCount, account, onOpen, hasServerSynced, setActiveNoteId]);

  // Remember the open note for this account.
  useEffect(() => {
    if (!activeNoteId) return;
    currentAccount().then((a) => writePlace(a, { noteId: activeNoteId }));
  }, [activeNoteId]);
  const [syncScroll, setSyncScroll] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const leftPaneRef = useRef<HTMLDivElement>(null);
  const rightPaneRef = useRef<HTMLDivElement>(null);
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);

  // Track text selection for split toolbar
  useEffect(() => {
    if (!splitNoteId) return;
    const check = () => {
      const sel = window.getSelection();
      setHasSelection(!!sel && !sel.isCollapsed && sel.toString().length > 0);
    };
    document.addEventListener("selectionchange", check);
    return () => document.removeEventListener("selectionchange", check);
  }, [splitNoteId]);

  // Sync scroll between panes (uses inner scrollable refs from NoteEditor)
  useEffect(() => {
    if (!syncScroll || !leftScrollRef.current || !rightScrollRef.current) return;
    const left = leftScrollRef.current;
    const right = rightScrollRef.current;
    let syncing = false;

    const syncLeft = () => {
      if (syncing) return;
      syncing = true;
      right.scrollTop = left.scrollTop;
      requestAnimationFrame(() => { syncing = false; });
    };
    const syncRight = () => {
      if (syncing) return;
      syncing = true;
      left.scrollTop = right.scrollTop;
      requestAnimationFrame(() => { syncing = false; });
    };

    left.addEventListener("scroll", syncLeft);
    right.addEventListener("scroll", syncRight);
    return () => {
      left.removeEventListener("scroll", syncLeft);
      right.removeEventListener("scroll", syncRight);
    };
  }, [syncScroll, splitNoteId]);

  const handleFindInOther = useCallback((direction: "left" | "right") => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString();
    if (!text) return;

    const pane = direction === "left" ? leftPaneRef.current : rightPaneRef.current;
    if (!pane) return;

    // Find text in the target pane's ProseMirror content
    const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const idx = (node.textContent || "").indexOf(text);
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + text.length);
        sel.removeAllRanges();
        sel.addRange(range);
        (node as any).parentElement?.scrollIntoView({ behavior: "smooth", block: "center" });
        break;
      }
    }
  }, []);

  const handleCopyToOther = useCallback((direction: "left" | "right") => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString();
    if (!text) return;

    // Insert at the end of the target note
    const targetNote = direction === "left" ? note : splitNote;
    if (!targetNote) return;
    const newContent = targetNote.content + "\n\n" + text;
    // One upload path per note: if the target pane's editor owns the note, it
    // makes the change and saves it; a direct save here would be a second writer.
    const handle = editorHandleFor(targetNote.id);
    if (handle) handle.replaceContent(handle.currentContent() + "\n\n" + text);
    else notesOperations.saveNoteContent(targetNote.id, newContent, targetNote.goal || 0, targetNote.goal_type || "");
  }, [note, splitNote, notesOperations]);

  const handleSwapPanes = useCallback(() => {
    if (!splitNote || !note) return;
    setActiveNoteId(splitNote.id);
    setSplitNoteId(note.id);
  }, [note, splitNote, setActiveNoteId]);

  if (isLoading && noteCount === 0) {
    return <LoadingSkeleton />;
  }

  if (!note) {
    return <EmptyState onNewNote={() => notesOperations.addNote()} />;
  }

  return (
    <div className="flex-1 flex h-full overflow-hidden relative">
      {/* Main editor */}
      <div ref={leftPaneRef} className={`flex-1 min-w-0 overflow-y-auto ${splitNote ? "border-r border-[var(--color-border-secondary)]" : ""}`}>
        <NoteEditor
          key={note.id}
          note={note}
          userId={userId}
          isAuthenticated={isAuthenticated}
          notesOperations={notesOperations}
          registerNoteFlush={registerNoteFlush}
          unregisterNoteFlush={unregisterNoteFlush}
          onToggleSplit={() => setSplitNoteId(splitNoteId ? null : "pick")}
          scrollRef={leftScrollRef}
        />
      </div>

      {/* Split toolbar */}
      {splitNote && (
        <>
          <SplitToolbar
            onFindInOther={handleFindInOther}
            onSyncScrollToggle={() => setSyncScroll((s) => !s)}
            syncScroll={syncScroll}
            onCopyToOther={handleCopyToOther}
            onSwap={handleSwapPanes}
            onClose={() => setSplitNoteId(null)}
            hasSelection={hasSelection}
          />
          <SplitToolbarMobile
            onFindInOther={handleFindInOther}
            onSyncScrollToggle={() => setSyncScroll((s) => !s)}
            syncScroll={syncScroll}
            onCopyToOther={handleCopyToOther}
            onSwap={handleSwapPanes}
            onClose={() => setSplitNoteId(null)}
            hasSelection={hasSelection}
          />
        </>
      )}

      {/* Split pane */}
      {splitNoteId && (
        <div ref={rightPaneRef} className="flex-1 min-w-0 flex flex-col bg-[var(--color-bg-primary)] overflow-y-auto">
          {splitNote ? (
            <NoteEditor
              key={splitNote.id}
              note={splitNote}
              userId={userId}
              isAuthenticated={isAuthenticated}
              notesOperations={notesOperations}
              registerNoteFlush={registerNoteFlush}
              unregisterNoteFlush={unregisterNoteFlush}
              onToggleSplit={() => setSplitNoteId(null)}
              onChangeSplitNote={() => setSplitNoteId("pick")}
              scrollRef={rightScrollRef}
            />
          ) : (
            <NotePicker
              currentNoteId={note.id}
              onPick={(id) => setSplitNoteId(id)}
              onClose={() => setSplitNoteId(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden">
      <div className="flex items-center justify-between px-4 md:px-8 py-1.5 border-b border-[var(--color-border-secondary)]">
        <div className="skeleton h-3 w-12 rounded" />
        <div className="flex gap-1">
          <div className="skeleton h-7 w-7 rounded-[var(--radius-md)]" />
          <div className="skeleton h-7 w-7 rounded-[var(--radius-md)]" />
          <div className="skeleton h-7 w-7 rounded-[var(--radius-md)]" />
        </div>
      </div>
      <div className="flex-1 overflow-hidden">
        <div className="max-w-[var(--content-width)] mx-auto px-4 md:px-8 py-6">
          <div className="skeleton h-8 w-2/3 rounded mb-3" />
          <div className="skeleton h-3 w-40 rounded mb-8" />
          <div className="space-y-3">
            <div className="skeleton h-4 w-full rounded" />
            <div className="skeleton h-4 w-5/6 rounded" />
            <div className="skeleton h-4 w-4/5 rounded" />
            <div className="skeleton h-4 w-full rounded" />
            <div className="skeleton h-4 w-3/4 rounded" />
          </div>
        </div>
      </div>
    </div>
  );
}

function EmptyState({ onNewNote }: { onNewNote: () => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center px-6 bg-[var(--color-canvas)]">
      <div className="max-w-[320px]">
        <h2 className="font-[family-name:var(--font-editor)] text-[24px] font-medium text-[var(--color-ink)]">
          Nothing open yet
        </h2>
        <p className="mt-2 text-[13.5px] leading-[1.55] text-[var(--color-ink-4)]">
          Pick a note from the sidebar, or press <Shortcut keys={["Mod", "J"]} /> to start a new one.
        </p>
        <button
          onClick={onNewNote}
          className="mt-5 inline-flex items-center gap-2 h-9 px-4 rounded-[var(--radius-7)] text-[13px] font-semibold bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90 transition-opacity"
        >
          <IconSquareRoundedPlus size={16} />
          New note
        </button>
      </div>
    </div>
  );
}

export function NoteEditor({
  note,
  userId,
  isAuthenticated,
  notesOperations,
  registerNoteFlush,
  unregisterNoteFlush,
  onToggleSplit,
  onChangeSplitNote,
  scrollRef,
}: {
  note: CombinedNote;
  userId: string;
  isAuthenticated: boolean;
  notesOperations: NotesOperations;
  registerNoteFlush: (noteId: string, flushFn: () => void) => void;
  unregisterNoteFlush: (noteId: string) => void;
  onToggleSplit?: () => void;
  onChangeSplitNote?: () => void;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const { sc: shortcutLabel } = useShortcut();
  const [title, setTitle] = useState(note.title);
  // For history snapshots taken from callbacks (collab onLocalSuperseded).
  const titleRef = useRef(title);
  titleRef.current = title;
  const isAuthenticatedRef = useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;
  // Live collaboration: the title in step with the room (title-sync.ts). Set
  // while this note's editor is in collab; a peer's rename shows here and in
  // the notes list at once (they save it; nothing is saved from here).
  const titleSyncRef = useRef<TitleSync | null>(null);
  const renameTitle = useCallback((t: string) => {
    setTitle(t);
    titleSyncRef.current?.local(t);
  }, []);
  const [content, setContent] = useState(note.content);
  const [contentFormat, setContentFormat] = useState(note.contentFormat || "html");
  const [isSaving, setIsSaving] = useState(false);
  // Honest save status: "Synced" is shown ONLY after a confirmed write. While
  // there are unsaved edits it reads "Saving…", and a failed/queued write reads
  // "Not saved" rather than falsely claiming success. "retrying": an attempt
  // failed and a quick retry is coming (useAutoSave backs off 1-2-4 s), still
  // shown as "Saving…". "Not saved" is only for a failure with no retry left:
  // a blip must not claim the edit is lost, since the retry that gets through
  // often finds the first attempt had landed.
  const [saveState, setSaveState] = useState<"clean" | "dirty" | "saving" | "retrying" | "error">("clean");
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;
  // Global sync-problem flag from the offline queue — queued edits are safe on
  // this device but the server sync is repeatedly failing.
  const [syncProblem, setSyncProblem] = useState(false);
  useEffect(() => subscribeProblem(setSyncProblem), []);
  // Wide view: global default + per-note override (read once on mount; the
  // component is keyed by note.id so this re-reads per note).
  const [wideDefault, setWideDefault] = useState(() => readWideDefault());
  const [noteWide, setNoteWide] = useState(() => readWideOverride(note.id));
  const [showPagePicker, setShowPagePicker] = useState(false);
  const [showGoalPicker, setShowGoalPicker] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  // The mobile editor nav's ··· button opens the note actions menu by event.
  useEffect(() => {
    const openActions = () => setCommandOpen(true);
    window.addEventListener("justnoted:open-note-actions", openActions);
    return () => window.removeEventListener("justnoted:open-note-actions", openActions);
  }, []);
  // Full-width formatting bar is portaled into this pane-level slot (below the
  // scroll area) so it spans the pane and never overlaps the note text.
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  // Chat — only surfaced once the note is actually shared with someone. The
  // panel itself (open state + unread) lives in ChatDrawer.
  const [chatAvailable, setChatAvailable] = useState(false);
  useEffect(() => {
    setChatAvailable(false);
    if (!isAuthenticated || note.source !== "supabase") return;
    let alive = true;
    noteChatAvailable(note.id).then((ok) => { if (alive) setChatAvailable(ok); });
    return () => { alive = false; };
  }, [note.id, note.source, isAuthenticated]);
  const [showGoalSuggestions, setShowGoalSuggestions] = useState(false);
  const lastVersionRef = useRef<number>(0);
  const [goalInput, setGoalInput] = useState(String(note.goal || ""));
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [editorRemountKey, setEditorRemountKey] = useState(0);
  const [viewMode, setViewMode] = useState<"rendered" | "source">("rendered");

  // Live collaboration for the owner (design surface 05): when this note is
  // shared with "Can edit", the owner joins the same Yjs room as its
  // collaborators so their edits merge instead of clobbering.
  const [collabConfig, setCollabConfig] = useState<CollabEditorConfig | null>(null);
  // True once the editor is bound to the loaded Yjs doc. Before that it is a
  // plain editor, and its saves are ordinary conflict-checked saves, not
  // projections of a doc (see saveContentNow). Set only from the editor's own
  // onState reports: the sharing probe can hand over a new config for the same
  // room without the editor re-binding.
  const collabBoundRef = useRef(false);
  // Reads the bound editor's Yjs doc state (base64), for background writes
  // (tab-close save, offline queue): they merge it into the note's doc instead
  // of version-checking. Set by the editor once bound (onDocState).
  const collabDocStateRef = useRef<{ roomKey: string; get: () => string | null } | null>(null);
  const currentCollabState = (): string | undefined => {
    const c = collabDocStateRef.current;
    if (!c || !collabBoundRef.current || c.roomKey !== prevNoteIdRef.current) return undefined;
    try {
      return c.get() ?? undefined;
    } catch {
      return undefined;
    }
  };

  // Read current collab state inside effects without making them re-run.
  const collabConfigRef = useRef(collabConfig);
  collabConfigRef.current = collabConfig;
  // Whether this owned note currently has an active share (link on, or people
  // granted access) — drives the subtle teal "shared" tell on the owner's own
  // view. Derived from the same getUsers probe below, so no extra fetch.
  const [noteIsShared, setNoteIsShared] = useState(false);
  // The owner announces themselves on a shared note's presence channel like
  // its recipients do (shared-note-inline.tsx), so the others (web and app)
  // see their avatar; and sees who else is in it.
  const presence = usePresence(noteIsShared && isAuthenticated && note.source === "supabase" ? note.id : null);
  // Bumped when this note's sharing changes (via the justnoted:shares-changed
  // event) so the probe below re-runs and the editor switches into/out of live
  // collaboration without a reload (A1).
  const [shareEpoch, setShareEpoch] = useState(0);
  const prevNoteIdRef = useRef<string | null>(null);
  // Assigned once flushSave exists (below); lets the probe flush pending saves
  // before switching a live note into/out of collab.
  const flushSaveRef = useRef<() => void>(() => {});

  useEffect(() => {
    let cancelled = false;
    const noteChanged = prevNoteIdRef.current !== note.id;
    prevNoteIdRef.current = note.id;
    // A different note: reset synchronously so the editor key never pairs a new
    // note id with the previous note's collab room.
    if (noteChanged) { setCollabConfig(null); setNoteIsShared(false); titleSyncRef.current = null; }

    // Leave collab (unshare / access removed): persist the live content first so
    // the plain editor that remounts shows the latest text.
    const exitCollab = () => {
      if (collabConfigRef.current && collabConfigRef.current.roomKey === note.id) {
        if (!noteChanged) {
          // The live editor is about to be replaced by a plain one seeded from
          // `content`. Its last keystrokes are still in its change debounce (the
          // doc normally saves them): take them now, or they vanish with it.
          const typing = !!document.activeElement?.closest(".ProseMirror");
          editorFlushRef.current?.({ live: true });
          flushSaveRef.current();
          // Typing carries on in the plain editor: keys pressed until it has
          // focus are held and typed into it (utils/swap-keys).
          if (typing) {
            holdKeysForSwap();
            useNotesStore.getState().requestEditorFocus(note.id);
          }
        }
        setCollabConfig(null);
        titleSyncRef.current = null;
      }
    };

    if (!isAuthenticated || note.source !== "supabase") {
      setNoteIsShared(false);
      exitCollab();
      return;
    }

    (async () => {
      try {
        const res = (await sharingOperation({ operation: "getUsers", noteId: note.id, currentUserId: userId })) as any;
        if (cancelled || note.id !== prevNoteIdRef.current) return;
        // A note counts as "shared" when its link is on (view/edit) or anyone
        // has been granted access — this drives the teal tell, independent of
        // whether live collab (edit) is active.
        setNoteIsShared(
          !!res?.success &&
            (((res.linkPermission ?? "off") !== "off") ||
              (Array.isArray(res?.users) && res.users.length > 0)),
        );
        // Collaboration is active when the link is "Can edit" OR at least one
        // person was granted edit — the owner must join the room in both cases,
        // otherwise their editor isn't on the CRDT channel and edits don't sync.
        const hasEditors = Array.isArray(res?.users) && res.users.some((u: any) => u?.role === "edit");
        const shouldCollab = !!res?.success && (res.linkPermission === "edit" || hasEditors);
        if (!shouldCollab) { exitCollab(); return; }
        // Already collaborating on this note — nothing to switch.
        if (collabConfigRef.current && collabConfigRef.current.roomKey === note.id) return;
        // The caret's name and colour come from the signed-in account: the
        // `userId` prop is this browser's local id, not the account.
        const me = await collabIdentity(createClient() as unknown as IdentityClient);
        if (cancelled || note.id !== prevNoteIdRef.current) return;
        // Flush pending local/cloud saves before switching a live note into
        // collab, so the ydoc seeds from the latest content (the editor's
        // single-seeder guard prevents an empty or duplicated doc).
        if (!noteChanged) flushSaveRef.current();
        const nid = note.id;
        const titleSync = new TitleSync(titleRef.current ?? "", (t) => {
          if (nid !== prevNoteIdRef.current || titleSyncRef.current !== titleSync) return;
          setTitle(t);
          // The notes list too; the collaborator who renamed it saves it.
          useNotesStore.getState().optimisticUpdateNote(nid, { title: t });
          announceNoteTitle({ noteId: nid, title: t });
        });
        titleSyncRef.current = titleSync;
        setCollabConfig({
          roomKey: nid,
          titleSync,
          user: me ? { name: me.name, color: me.color } : { name: "Someone", color: colorForUser(userId) },
          load: () => fetchCollabState({ noteId: nid }),
          save: (state) => saveCollabDoc({ noteId: nid, state }).then((r) => r.state ?? null),
          // The text this note opened on: edits made since (in the plain editor
          // before this switch, or before the doc is ready) are carried into
          // the doc when it still holds that text.
          base: openingContentRef.current ?? "",
          // Until bound, this is a plain editor whose saves are conflict-checked
          // (projection only once bound): if the doc can't load, keep editing
          // while the editor retries it in place.
          editableWhileUnavailable: true,
          onState: (state) => {
            if (note.id !== prevNoteIdRef.current) return;
            collabBoundRef.current = state === "ready";
          },
          // Doc edits of ours still in the offline queue (or a closing tab's
          // handoff): merged into the doc as it loads.
          localStates: async () => {
            const states = await getQueuedCollabStates(nid);
            const h = peekHandoff(nid);
            if (h?.collabState) states.push(h.collabState);
            return states;
          },
          onDocState: (get) => {
            if (get) collabDocStateRef.current = { roomKey: nid, get };
            else if (collabDocStateRef.current?.roomKey === nid) collabDocStateRef.current = null;
          },
          onLocalSuperseded: (markdown) => {
            void saveVersion(nid, titleRef.current ?? "", markdown, "markdown", "safety");
          },
        });
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [note.id, note.source, userId, isAuthenticated, shareEpoch]);

  // Re-probe sharing when this note is shared/unshared while open (A1).
  useEffect(() => {
    const onSharesChanged = (e: Event) => {
      const id = (e as CustomEvent)?.detail?.noteId;
      if (!id || id === note.id) setShareEpoch((n) => n + 1);
    };
    window.addEventListener("justnoted:shares-changed", onSharesChanged);
    return () => window.removeEventListener("justnoted:shares-changed", onSharesChanged);
  }, [note.id]);

  const titleInputRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow the title textarea so long titles wrap onto multiple lines.
  const autoGrowTitle = useCallback((el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(() => {
    if (titleInputRef.current) autoGrowTitle(titleInputRef.current);
  }, [title, autoGrowTitle]);
  // Re-measure whenever the title's WIDTH changes. A single mount-time measure
  // can fire while the editor is still animating in (sidebar/note transition on
  // mobile) at a near-zero width, wrapping the title into many lines and locking
  // in a huge height that never corrects. Observing width also handles rotation
  // and focus-mode width changes. Gated on width so our own height writes don't
  // loop the observer.
  useEffect(() => {
    const el = titleInputRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w !== lastWidth) {
        lastWidth = w;
        autoGrowTitle(el);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [autoGrowTitle]);
  const dropZoneRef = useRef<HTMLDivElement>(null);
  // Set by the editor's first real input event since it (re)mounted (typing,
  // paste, drop, an editing key — MilkdownEditor's onUserInput; any change in
  // the source textarea). From then on no emission is the load
  // re-serialisation: a keystroke in the first second is an edit like any other.
  const editorInputSeenRef = useRef(false);
  const markEditorInput = useCallback(() => {
    editorInputSeenRef.current = true;
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // THE "last saved content" for this note: shared with useAutoSave (passed as
  // its lastSavedRef), so the editor's idea of clean and the autosave's idea of
  // what still needs saving can never disagree.
  const lastSavedContentRef = useRef(note.content);
  // The text known to be on the server, and when (queueClock) the save that
  // put it there started: set by each save that lands, and at ownership grant
  // when nothing for this note is queued or cached as an unsynced local edit.
  // Null while that is unknown. An edit back to exactly this text after a
  // failed save drops what was queued since (see handleContentChange). With
  // any other baseline (never confirmed: the text may itself be unsynced) the
  // queue is left alone.
  const confirmedSaveRef = useRef<{ at: number; content: string } | null>(null);
  // The text this editor opened on, and the cached copy's localEdit mark for
  // it at open (read before this editor writes anything): false = synced,
  // true/number = unsynced. An edit back to the opening text that was never
  // confirmed here puts that mark back (see localEditForReturn): deleting a
  // typed character must not make unsynced text look synced.
  const openingContentRef = useRef(note.content);
  const openingMarkRef = useRef<Promise<number | boolean> | null>(null);
  useEffect(() => {
    const opened = note.content;
    const storeMark = note.localEdit;
    openingMarkRef.current = getLocalNote(note.id)
      .then((cached): number | boolean => {
        if (cached && sameNoteContent(cached.content, opened)) return cached.localEdit || storeMark || false;
        // No copy, or a different one: we can't tell this text is on the
        // server, so keep it unsynced.
        return storeMark || true;
      })
      .catch(() => storeMark || true);
    // Once per mount (the editor is keyed by note id): the state at open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Milkdown parses the stored Markdown and serialises it back on mount; that
  // round-trip can change the bytes without changing meaning and is emitted via
  // onChange. It is NOT a user edit, so we adopt it as the clean baseline (see
  // decideEditorChange) — opening a note must never save / bump updated_at /
  // snapshot. We only arm this for a note that loaded WITH content: an empty new
  // note has nothing to re-serialise, so its first emission is a real keystroke.
  const awaitingLoadEmissionRef = useRef(false);
  const mountTimeRef = useRef(0);
  // Arm on (re)mount: a note that loaded WITH content will emit one load
  // re-serialisation we must not treat as an edit. mountTimeRef here is a
  // fallback — it's re-stamped accurately from the editor's own ready signal
  // (handleEditorReady), so a slow lazy-load can't push the emission past the
  // window and make opening a note look like an edit.
  // A remount made by replaceContent (version restore, copy from the other
  // pane) IS the user's input: the mount it creates starts with input seen, so
  // its first emission (the new text) is an edit, never the load emission.
  const editorRemountKeyRef = useRef(editorRemountKey);
  editorRemountKeyRef.current = editorRemountKey;
  const inputCarriedToKeyRef = useRef<number | null>(null);
  const inputSeenAtMount = () => inputCarriedToKeyRef.current === editorRemountKeyRef.current;
  useEffect(() => {
    awaitingLoadEmissionRef.current = (lastSavedContentRef.current ?? "").trim().length > 0;
    editorInputSeenRef.current = inputSeenAtMount();
    mountTimeRef.current = Date.now();
  }, [editorRemountKey]);
  const handleEditorReady = useCallback(() => {
    mountTimeRef.current = Date.now();
    awaitingLoadEmissionRef.current = (lastSavedContentRef.current ?? "").trim().length > 0;
    editorInputSeenRef.current = inputSeenAtMount();
  }, []);
  const toast = useToast();

  const hasServerSynced = useNotesStore((s) => s.hasServerSynced);
  const isHydrating = !hasServerSynced;

  // One upload path per note (utils/note-ownership): this editor uploads the
  // note only while it holds the note's edit lock. Another tab with the same
  // note open keeps it until it closes; meanwhile this one is read-only and
  // follows that tab's saves (cross-tab broadcast / realtime / refresh).
  const [ownsNote, setOwnsNote] = useState(false);
  const ownsNoteRef = useRef(false);
  // Read-only ONLY once we know another tab holds the note. Until the lock
  // answers (a few ms) typing is allowed; uploads wait for writerReady.
  const [editingElsewhere, setEditingElsewhere] = useState(false);
  const editingElsewhereRef = useRef(false);
  // Resolves once this editor may upload: it owns the note and has settled any
  // text still queued for it. Every save awaits it.
  const writerReadyRef = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null);
  if (!writerReadyRef.current) {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    writerReadyRef.current = { promise, resolve };
  }
  // Saves this editor has started and not finished — the lock is held until
  // they're done.
  const savesInFlightRef = useRef(new Set<Promise<unknown>>());

  // The note version this editor is editing FROM. Pinned and passed to the save
  // so an edit made during initial sync is CAS'd against where it started — if
  // the server has since advanced, that triggers the conflict path (a conflicted
  // copy) instead of a silent overwrite. Advanced on a clean adopt / successful
  // save; left alone while there are unsaved edits.
  const baseVersionRef = useRef(note.version);
  // Re-pinned only when a different note loads, never on a version change
  // (that's what the save path advances it on), so the version is read here.
  const noteVersionRef = useRef(note.version);
  noteVersionRef.current = note.version;
  useEffect(() => { baseVersionRef.current = noteVersionRef.current; }, [note.id]);

  // Hydration lock, time-boxed (editor-lock change, option c+d). The editor is
  // read-only only until this note reconciles. After 300ms it fades and shows
  // "Syncing your notes…"; after 5s the lock releases on the cached content and
  // surfaces a sync-problem status, so a slow/stalled sync never traps the user.
  // Editing before reconcile is safe — edits persist locally and save against
  // baseVersionRef, so a newer server version becomes a conflicted copy.
  const [lockReleased, setLockReleased] = useState(false);
  const [showSyncingNotice, setShowSyncingNotice] = useState(false);
  const locked = isHydrating && !lockReleased;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  // Read-only while another tab owns the note.
  const readOnly = locked || editingElsewhere;
  const timedOut = lockReleased && isHydrating;
  useEffect(() => {
    if (!isHydrating) { setLockReleased(false); setShowSyncingNotice(false); return; }
    const fade = setTimeout(() => setShowSyncingNotice(true), 300);
    const release = setTimeout(() => setLockReleased(true), 5000);
    return () => { clearTimeout(fade); clearTimeout(release); };
  }, [isHydrating]);

  // Sync progress bar — eases up while loading, then completes to 100% and
  // lingers briefly so the user actually sees it finish before it fades.
  const [syncBar, setSyncBar] = useState<"loading" | "done" | "hiding" | "hidden">(
    isHydrating ? "loading" : "hidden",
  );
  const [syncFill, setSyncFill] = useState(isHydrating ? 4 : 100);
  useEffect(() => {
    if (isHydrating) setSyncBar("loading");
    else setSyncBar((s) => (s === "loading" ? "done" : s));
  }, [isHydrating]);
  useEffect(() => {
    if (syncBar === "loading") {
      const t = setTimeout(() => setSyncFill(90), 40); // ease toward 90%
      return () => clearTimeout(t);
    }
    if (syncBar === "done") {
      setSyncFill(100);
      const t = setTimeout(() => setSyncBar("hiding"), 450); // hold 100% visible
      return () => clearTimeout(t);
    }
    if (syncBar === "hiding") {
      const t = setTimeout(() => setSyncBar("hidden"), 260); // then fade out
      return () => clearTimeout(t);
    }
  }, [syncBar]);

  const noteSource = note.source;
  const notebooks = useNotebooks();
  const notebook = note.notebookId
    ? notebooks.find((nb) => nb.id === note.notebookId)
    : null;

  // Tags (own notes) — the vocabulary + this note's assignments live in the
  // store; the sidebar loads them. Chips mirror the sidebar card styling.
  const allTags = useNotesStore((s) => s.tags);
  const noteTagMap = useNotesStore((s) => s.noteTagMap);
  const assignedTags = useMemo(
    () =>
      (noteTagMap[note.id] || [])
        .map((id) => allTags.find((t) => t.id === id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t)),
    [noteTagMap, note.id, allTags],
  );

  const [pageFormat, setPageFormat] = useState("novel");
  const [goalTarget, setGoalTarget] = useState(note.goal || 0);
  const [goalType, setGoalType] = useState<"" | "words" | "characters">(note.goal_type || "");

  const { wordCount, charCount, readingTime, pageEstimate, progressPercentage } =
    useNoteStatistics(content, pageFormat, { target: goalTarget, type: goalType });

  // One upload path: only once this editor owns the note (writerReady).
  const saveContentNow = useCallback(
    async (newContent: string, attempt?: SaveAttempt) => {
      // Failed, but useAutoSave retries shortly: keep "Saving…" up.
      const failedState = (attempt?.retriesLeft ?? 0) > 0 ? "retrying" : "error";
      await writerReadyRef.current!.promise;
      if (newContent === lastSavedContentRef.current) return true;
      const startedAt = queueClock();

      setIsSaving(true);
      setSaveState("saving");
      try {
        if (notesOperations.saveNoteContent) {
          const result = await notesOperations.saveNoteContent(
            note.id,
            newContent,
            goalTarget,
            goalType,
            // When this note is on the Yjs CRDT, the content write is a merged
            // projection — the server skips CAS (verified against note_ydoc), so
            // collaborative edits don't spawn spurious conflicted copies. Read
            // through refs: this callback's deps don't include the collab state,
            // and a stale closure sent CAS saves that collided with collaborators'.
            // baseVersion pins the version we edited from (see baseVersionRef).
            {
              projection: !!collabConfigRef.current && collabBoundRef.current,
              baseVersion: baseVersionRef.current,
              // Queued if it fails: the replay merges the doc, not a version check.
              collabState: currentCollabState,
            },
          );
          // A non-throwing failure (server rejected / queued offline) must
          // propagate so useAutoSave keeps the content dirty and retries.
          // Do NOT advance lastSavedContentRef or report success here.
          if (result && result.success === false) {
            setSaveState(failedState);
            return false;
          }
          // Advance the pinned base to the version the server now holds.
          const savedVersion = (result as { version?: number } | undefined)?.version;
          if (typeof savedVersion === "number") {
            baseVersionRef.current = savedVersion;
          }
        }
        lastSavedContentRef.current = newContent;
        confirmedSaveRef.current = { at: startedAt, content: newContent };
        setSaveState("clean");

        // Save version snapshot every 5 minutes
        const now = Date.now();
        if (now - lastVersionRef.current > 300000 && isAuthenticatedRef.current) {
          lastVersionRef.current = now;
          saveVersion(note.id, titleRef.current, newContent, "markdown").catch(() => {});
        }
        return true;
      } catch {
        setSaveState(failedState);
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [note.id, goalTarget, goalType, notesOperations],
  );

  // Every save of this note's text by this editor. Tracked so the edit lock is
  // held until the last one has landed (see the ownership effect).
  const saveContent = useCallback(
    (newContent: string, _isManual?: boolean, attempt?: SaveAttempt): Promise<boolean> => {
      if (newContent === lastSavedContentRef.current) return Promise.resolve(true);
      const run = saveContentNow(newContent, attempt);
      savesInFlightRef.current.add(run);
      run.finally(() => savesInFlightRef.current.delete(run));
      return run;
    },
    [saveContentNow],
  );

  // The editor's synchronous flush (LazyTextBlock → Milkdown). Run before every
  // save-on-leave so keystrokes still inside the editor's ~300ms of change
  // debouncing reach handleContentChange instead of dying with the editor.
  const editorFlushRef = useRef<EditorFlush | null>(null);
  const { debouncedSave, flushSave, cancelSave, setLatestContent, isDirty } = useAutoSave(
    content,
    saveContent,
    undefined,
    { onBeforeFlush: () => editorFlushRef.current?.(), lastSavedRef: lastSavedContentRef },
  );
  flushSaveRef.current = flushSave;

  useEffect(() => {
    registerNoteFlush(note.id, flushSave);
    return () => unregisterNoteFlush(note.id);
  }, [note.id, flushSave, registerNoteFlush, unregisterNoteFlush]);

  // B7: flush the open note's dirty buffer on demand (e.g. right before an
  // account switch) so it is saved under the CURRENT session. Register the flush
  // promise with the dispatcher (when it provides a `register` callback) so the
  // caller can strictly await the save rather than guessing at a delay.
  useEffect(() => {
    const onFlush = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | {
            register?: (p: Promise<unknown>) => void;
            dirty?: (noteId: string, source?: string) => void;
          }
        | undefined;
      // A failed save is queued before flushSave settles; text that is still
      // unsaved after it (the save threw before queueing, or couldn't start)
      // is reported so a sign-out never counts it as synced.
      const p = Promise.resolve(flushSave()).finally(() => {
        if (isDirty()) detail?.dirty?.(note.id, noteSource);
      });
      if (detail && typeof detail.register === "function") detail.register(p);
    };
    window.addEventListener("justnoted:flush-saves", onFlush);
    return () => window.removeEventListener("justnoted:flush-saves", onFlush);
  }, [flushSave, isDirty, note.id, noteSource]);

  // Immediate local persistence (Phase 0 — local-first): keep the store + IDB
  // cache within ~0.5s of the latest keystroke, decoupled from the 2s cloud
  // debounce, so a tab close / crash / note switch never loses more than a
  // moment's typing even if the cloud save hasn't fired yet.
  const localPersistTimerRef = useRef<NodeJS.Timeout | null>(null);
  const writeLocal = useCallback(
    (value: string, localEdit: boolean | number) => {
      const { optimisticUpdateNote, notes } = useNotesStore.getState();
      optimisticUpdateNote(note.id, { content: value, contentFormat: "markdown" });
      // The store's copy as of NOW: a save that landed since this timer was set
      // has raised its version, and the cache must carry that version (a stale
      // one makes the next load's save conflict with our own text).
      const live = notes.find((n) => n.id === note.id) ?? note;
      saveNoteToLocal(
        { ...live, content: value, contentFormat: "markdown", updatedAt: Date.now() },
        { localEdit },
      ).catch(() => {});
    },
    [note],
  );
  const persistLocal = useCallback(
    (value: string) => {
      if (localPersistTimerRef.current) clearTimeout(localPersistTimerRef.current);
      localPersistTimerRef.current = setTimeout(() => writeLocal(value, true), 500);
    },
    [writeLocal],
  );

  // The editor's latest value, synchronously (`content` state lags a render, and
  // an unload handler never gets that render).
  const latestValueRef = useRef(content);
  // Follow programmatic replacements too (reconcile, restore, note change).
  useEffect(() => {
    latestValueRef.current = content;
  }, [content]);

  // Tab hiding / closing (dispatched by NoteWrapper just before its flush): make
  // any unsaved text durable NOW — IDB copy + offline-queue entry, plus a
  // keepalive save for cloud notes on close. The regular flushSave runs right
  // after and clears the queue entry once its save lands.
  useEffect(() => {
    const onLeaving = (e: Event) => {
      const closing = !!(e as CustomEvent<{ closing?: boolean }>).detail?.closing;
      // Pull keystrokes still inside the editor's change debounce.
      editorFlushRef.current?.();
      const value = latestValueRef.current;
      if (value === lastSavedContentRef.current) return;
      if (localPersistTimerRef.current) {
        clearTimeout(localPersistTimerRef.current);
        localPersistTimerRef.current = null;
      }
      notesOperations.persistForLeave(note.id, value, goalTarget, goalType, {
        baseVersion: baseVersionRef.current,
        closing,
        collabState: currentCollabState(),
      });
    };
    window.addEventListener("justnoted:leaving", onLeaving);
    return () => window.removeEventListener("justnoted:leaving", onLeaving);
  }, [note.id, goalTarget, goalType, notesOperations]);

  // Cancel any pending local write on unmount — the final content is covered by
  // the auto-save flush; this just prevents a stray post-unmount store write.
  useEffect(() => {
    return () => {
      if (localPersistTimerRef.current) {
        clearTimeout(localPersistTimerRef.current);
        localPersistTimerRef.current = null;
      }
    };
  }, []);

  const handleContentChange = useCallback(
    (value: string) => {
      // Ignore edits only while the lock is engaged (not merely while hydrating —
      // after the 5s release, editing cached content is allowed and safe), and
      // while another tab owns the note.
      if (lockedRef.current || editingElsewhereRef.current) return;

      latestValueRef.current = value;
      setContent(value);
      setContentFormat("markdown");
      // Synchronously too: during an unmount flush there is no next render.
      setLatestContent(value);

      // Classify the emission: the editor's load re-serialisation (adopt as the
      // clean baseline, never save) vs a real edit (persist). This is the ONE
      // place a note-open could masquerade as an edit; keeping the logic in a
      // pure helper lets it be tested directly.
      const decision = decideEditorChange({
        value,
        baseline: lastSavedContentRef.current,
        awaitingLoadEmission: awaitingLoadEmissionRef.current,
        userInputSinceMount: editorInputSeenRef.current,
        msSinceMount: Date.now() - mountTimeRef.current,
      });
      // The first emission after (re)mount is now consumed either way.
      awaitingLoadEmissionRef.current = false;

      if (decision.adoptBaseline) {
        // content === lastSavedContentRef keeps the "clean" invariant, so the
        // auto-save flush (which shares this ref) sees nothing to save.
        // The same text, re-serialised: still the confirmed one if it was.
        const confirmed = confirmedSaveRef.current;
        if (confirmed && confirmed.content === lastSavedContentRef.current) {
          confirmedSaveRef.current = { ...confirmed, content: value };
        }
        if (openingContentRef.current === lastSavedContentRef.current) openingContentRef.current = value;
        lastSavedContentRef.current = value;
        return;
      }
      if (decision.backToBaseline) {
        // An edit undone before its save went out (typed and deleted, say), or
        // after its save failed. Drop what is still pending for it: the
        // autosave (it would no-op and leave "Saving…" up for good), the
        // IndexedDB write-ahead copy (it holds the undone text marked as a
        // local edit, which the next load would push back to the server) and,
        // when this text is the last confirmed save's, the offline-queue
        // entries queued since (a later replay would push the undone text). A
        // save already in flight is left to finish: useAutoSave sees the text
        // changed under it and saves this one.
        // The cached copy goes back to this text with the right mark: cleared
        // only for text this editor saw land; the opening text gets its mark
        // from open (unsynced stays unsynced); queue entries from before open
        // are never touched.
        const state = saveStateRef.current;
        if ((state === "dirty" || state === "error" || state === "retrying") && savesInFlightRef.current.size === 0) {
          const confirmed = confirmedSaveRef.current;
          const onConfirmed = !!confirmed && sameNoteContent(confirmed.content, value);
          // After a failed save the baseline may itself be unsynced (it was
          // never confirmed here): keep the queue and the "Not saved" state.
          // A waiting quick retry would now find nothing to save and never
          // report back, so settle it as the failure it is.
          if ((state === "error" || state === "retrying") && !onConfirmed) {
            if (state === "retrying") {
              cancelSave();
              setSaveState("error");
            }
            return;
          }
          cancelSave();
          if (localPersistTimerRef.current) {
            clearTimeout(localPersistTimerRef.current);
            localPersistTimerRef.current = null;
          }
          const confirmedContent = onConfirmed ? confirmed!.content : null;
          const openingContent = openingContentRef.current;
          void (openingMarkRef.current ?? Promise.resolve(true)).then((openingMark) =>
            writeLocal(
              value,
              localEditForReturn({
                value,
                confirmedContent,
                openingContent,
                openingMark,
                same: sameNoteContent,
              }),
            ),
          );
          if (onConfirmed) {
            dropUpdatesQueuedSince(note.id, confirmed!.at).catch(() => {});
            useNotesStore.getState().setSaveError(note.id, false);
          }
          setSaveState("clean");
          useNotesStore.getState().setEditing(note.id, false); // as a landed save does
        }
        return;
      }
      if (!decision.persist) return;

      setSaveState("dirty");
      useNotesStore.getState().setEditing(note.id, true);
      persistLocal(value);
      debouncedSave();
    },
    [note.id, debouncedSave, cancelSave, persistLocal, writeLocal, setLatestContent],
  );

  // ── Ownership: one upload path per note (utils/note-ownership) ──────────

  /** Put `value` in the editor as an edit; the autosave uploads it. */
  const replaceContent = useCallback(
    (value: string) => {
      if (editingElsewhereRef.current) return;
      latestValueRef.current = value;
      setContent(value);
      setContentFormat("markdown");
      setLatestContent(value);
      // Milkdown is mount-only. The new mount starts with input seen (see
      // inputSeenAtMount), so its first emission is saved, never adopted.
      setEditorRemountKey((k) => {
        inputCarriedToKeyRef.current = k + 1;
        return k + 1;
      });
      setSaveState("dirty");
      useNotesStore.getState().setEditing(note.id, true);
      persistLocal(value);
      debouncedSave();
    },
    [note.id, setLatestContent, persistLocal, debouncedSave],
  );

  /** A background path found unsynced text for this note (e.g. the startup
   *  reconcile): upload it through this editor's own save, on `local.version`. */
  const uploadThroughEditor = useCallback(
    async (local: CombinedNote) => {
      if (!ownsNoteRef.current) return;
      editorFlushRef.current?.();
      const value = latestValueRef.current;
      // We've typed since: our pending autosave carries newer text already.
      if (!sameNoteContent(value, local.content)) return;
      if (typeof local.version === "number") baseVersionRef.current = local.version;
      lastSavedContentRef.current = "\u0000"; // force saveContent past its no-op check
      await saveContent(value);
    },
    [saveContent],
  );

  /** Saves made by this editor's own controls (goal, restore) — owner only. */
  const saveAsOwner = useCallback(
    async (...args: Parameters<NotesOperations["saveNoteContent"]>) => {
      if (editingElsewhereRef.current) return { success: false };
      await writerReadyRef.current!.promise;
      return notesOperations.saveNoteContent(...args);
    },
    [notesOperations],
  );

  // When ownership is granted, take over any text another tab left behind for
  // this note, BEFORE this editor writes anything (and, if we waited for the
  // note, before the user can type — see the ownership effect). Sources,
  // strongest first: a closing tab's handoff message, a queued offline update,
  // an unconfirmed cached copy (localEdit). utils/takeover decides:
  //   - adopt: clean editor, text made on the version we hold → it becomes this
  //     editor's edit (our autosave uploads it);
  //   - replay: clean editor, other base → the server CAS decides (apply, copy
  //     or no-op), then follow the server copy;
  //   - copy: the user already typed here → the text is saved as a
  //     "(conflicted copy)" now, and the note keeps the user's words.
  // Also run while owning, for a handoff that arrives late (`incoming`).
  // Returns the text to adopt as an edit, if any.
  const settlePendingEdits = useCallback(
    async (incoming?: LeaveHandoff): Promise<{ content: string; base: number } | null> => {
      try {
        const handoff = incoming ?? peekHandoff(note.id);
        const queued = handoff ? undefined : (await getPendingContentByNote()).get(note.id);
        const cached = handoff || queued ? undefined : await getLocalNote(note.id);
        const live = useNotesStore.getState().notes.find((n) => n.id === note.id);
        if (!handoff && !queued && !live?.localEdit && !cached?.localEdit && confirmedSaveRef.current === null) {
          // Nothing left behind: the text we opened is the server's. Entries
          // queued from here on are this editor's.
          confirmedSaveRef.current = { at: queueClock(), content: lastSavedContentRef.current };
        }
        editorFlushRef.current?.();
        const decision = decideTakeover({
          editorText: latestValueRef.current,
          clean: latestValueRef.current === lastSavedContentRef.current,
          onVersion: live?.version ?? baseVersionRef.current,
          pending: handoff ?? queued,
          cached,
        });
        const done = () => handoff && settleHandoff(note.id, handoff.copyId);
        if (decision.kind === "none") {
          done();
          return null;
        }
        if (decision.kind === "adopt") {
          done();
          return { content: decision.content, base: decision.base };
        }
        // replay / copy go through the queue: make sure the text is in it.
        let copyId = handoff?.copyId;
        if (decision.from === "cached" && cached) {
          copyId = uuidv4();
          const uid = useNotesStore.getState().userId;
          if (!uid) return null;
          await enqueue({
            type: "update",
            noteId: note.id,
            source: note.source,
            userId: uid,
            content: cached.content,
            goal: cached.goal ?? 0,
            goalType: (cached.goal_type as "" | "words" | "characters") ?? "",
            baseVersion: cached.version,
            copyId,
          });
        }
        await settleQueueWrites(); // a handoff's entry is queued by the app-wide receiver
        if (decision.kind === "copy") {
          await replayAsCopy(note.id, copyId);
        } else {
          await replayQueuedFor(note.id);
          // Follow the server copy; the store update reaches the editor through
          // the adopt effect (we're still clean).
          await notesOperations.refreshSingleNote(note.id);
        }
        done();
        return null;
      } catch {
        return null; // best effort: anything left replays once the note is closed
      }
    },
    [note.id, note.source, notesOperations],
  );
  const settlePendingEditsRef = useRef(settlePendingEdits);
  settlePendingEditsRef.current = settlePendingEdits;
  const replaceContentRef = useRef(replaceContent);
  replaceContentRef.current = replaceContent;
  // Settled: owner, and any left-behind text has been dealt with.
  const settledRef = useRef(false);

  const applyAdopt = (adopt: { content: string; base: number } | null) => {
    if (!adopt) return;
    baseVersionRef.current = adopt.base;
    replaceContentRef.current(adopt.content);
  };
  const applyAdoptRef = useRef(applyAdopt);
  applyAdoptRef.current = applyAdopt;

  useEffect(() => {
    // Never reassigned: the cleanup waits on the same Set the saves land in.
    const savesInFlight = savesInFlightRef.current;
    let cancelled = false;
    settledRef.current = false;
    const release = acquireNoteOwnership(
      note.id,
      () => {
        // We waited for another tab (it closed or let go): stay read-only until
        // its left-behind text is settled, so nothing can be typed over it.
        const waited = editingElsewhereRef.current;
        if (!waited) {
          editingElsewhereRef.current = false;
          setEditingElsewhere(false);
        }
        ownsNoteRef.current = true;
        setOwnsNote(true);
        // Settle what was left behind, then let edits and saves go.
        settlePendingEditsRef.current().then(async (adopt) => {
          if (cancelled) return;
          editingElsewhereRef.current = false; // before the adopt: it's an edit
          setEditingElsewhere(false);
          applyAdoptRef.current(adopt);
          settledRef.current = true;
          writerReadyRef.current!.resolve();
          // A handoff that arrived while we were settling.
          if (peekHandoff(note.id) && !cancelled) {
            applyAdoptRef.current(await settlePendingEditsRef.current());
          }
        });
      },
      () => {
        // Another tab has it: read-only, following its saves, until it lets go.
        editingElsewhereRef.current = true;
        setEditingElsewhere(true);
      },
    );
    return () => {
      cancelled = true;
      ownsNoteRef.current = false;
      // useAutoSave's unmount flush (declared earlier, so it cleaned up first)
      // has already started any last save: hold the lock until every save this
      // editor started has landed, so another tab can't start writing first.
      const saves = [...savesInFlight];
      release(async () => {
        await Promise.allSettled(saves);
        await waitForNoSaveInFlight(note.id);
      });
    };
  }, [note.id]);

  // A closing tab's handoff for this note (utils/leave-handoff). Until we own
  // and have settled, the grant-time settle picks it up (peekHandoff); after
  // that, settle it now — adopt if still clean, else a conflicted copy.
  useEffect(() => {
    return subscribeNoteHandoffs(note.id, (h) => {
      if (!ownsNoteRef.current || !settledRef.current) return;
      settlePendingEditsRef.current(h).then((adopt) => applyAdoptRef.current(adopt));
    });
  }, [note.id]);

  useEffect(() => {
    if (!ownsNote) return;
    return registerEditorHandle(note.id, {
      upload: (local) => void uploadThroughEditor(local),
      replaceContent,
      currentContent: () => {
        editorFlushRef.current?.();
        return latestValueRef.current;
      },
    });
  }, [ownsNote, note.id, uploadThroughEditor, replaceContent]);

  // When the hydration lock releases, pull the freshest reconciled content in
  // from the store and remount the editor so Milkdown (mount-only) shows it.
  // Safe because the editor was read-only throughout hydration.
  const didReconcileRef = useRef(false);
  useEffect(() => {
    if (!hasServerSynced || didReconcileRef.current) return;
    didReconcileRef.current = true;
    const latest = useNotesStore.getState().notes.find((n) => n.id === note.id);
    if (!latest) return;
    // The cache can paint the editor a version behind the server. If the
    // server's (higher) version holds exactly the text this editor started from,
    // it's our own earlier save: move the base forward even with unsaved edits,
    // so the next save isn't a "(conflicted copy)" of our own text.
    baseVersionRef.current = baseAfterIncoming({
      base: baseVersionRef.current,
      baseContent: lastSavedContentRef.current,
      incomingVersion: latest.version,
      incomingContent: latest.content,
      same: sameNoteContent,
    }) ?? baseVersionRef.current;
    // Keep in-progress edits: if the editor has unsaved local changes (possible
    // now that editing is allowed during the 5s window), DON'T clobber them.
    // They stay in the editor and save against baseVersionRef (the pre-sync
    // version), so a newer server version becomes a conflicted copy rather than a
    // silent overwrite. baseVersionRef is deliberately NOT advanced here.
    if (content !== lastSavedContentRef.current) return;
    // Same for an edit of ours still on its way (see shouldAdoptIncoming).
    if (latestValueRef.current !== lastSavedContentRef.current || savesInFlightRef.current.size > 0) return;
    if (latest.content !== content) {
      setContent(latest.content);
      setContentFormat(latest.contentFormat || "markdown");
      lastSavedContentRef.current = latest.content;
      setEditorRemountKey((k) => k + 1);
    }
    baseVersionRef.current = latest.version; // clean adopt — move the base forward
  }, [hasServerSynced, note.id, content]);

  // Adopt an external content change into the OPEN editor — e.g. another tab
  // saved this note and it reached the store via BroadcastChannel/realtime. Only
  // when we have no unsaved local edits, so in-progress typing is never clobbered
  // (a genuine concurrent edit is handled by the conflict path instead).
  useEffect(() => {
    // In live collaboration the Yjs doc is the source of truth, not the store's
    // note.content. Adopting store content here would remount the editor and
    // tear down/recreate the ydoc — the "refreshes on its own" bug (A2).
    // Deletion/unshare are handled elsewhere (the note leaves the store, or the
    // collab probe flips collabConfig back to null and re-enables this).
    if (collabConfigRef.current) return;
    if (isHydrating) return;
    // Our own earlier save coming back at a higher version (same text as our
    // base): adopt the version as the base, whether or not we have unsaved edits.
    baseVersionRef.current = baseAfterIncoming({
      base: baseVersionRef.current,
      baseContent: lastSavedContentRef.current,
      incomingVersion: note.version,
      incomingContent: note.content,
      same: sameNoteContent,
    }) ?? baseVersionRef.current;
    if (note.content === content) return; // nothing new
    if (content !== lastSavedContentRef.current) return; // we have unsaved edits — keep them
    // Only a genuinely NEWER server version, and never while this editor still
    // has an edit of its own on its way (see shouldAdoptIncoming): the newest
    // local edit wins. A background refresh (the 12s visible poll, realtime,
    // BroadcastChannel) routinely returns the server's own re-serialised echo of
    // the note WE just saved: same version, textually different (the markdown
    // round-trip collapses blank lines). baseVersionRef is the version this
    // editor is based on (advanced on every save and clean adopt); anything <= it
    // is our own echo or older. And a save of ours landing reaches the store
    // (its text, its new version) before saveContentNow records it: adopting
    // then put an older state back — untick a task while the tick's save is out,
    // and it snapped back to ticked. saveState is a dependency so that an edit
    // from elsewhere skipped meanwhile is still picked up once our saves settle.
    if (
      !shouldAdoptIncoming({
        incoming: note.content,
        incomingVersion: note.version,
        editorText: latestValueRef.current,
        lastSaved: lastSavedContentRef.current,
        baseVersion: baseVersionRef.current,
        saveInFlight: savesInFlightRef.current.size > 0,
      })
    )
      return;
    setContent(note.content);
    setContentFormat(note.contentFormat || "markdown");
    lastSavedContentRef.current = note.content;
    baseVersionRef.current = note.version; // clean adopt — move the base forward
    setEditorRemountKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.content, note.version, saveState]);

  // Focus the editor body (caret at the end) when:
  //  - a freshly-created note opens. Without this the cursor never enters the
  //    note: keystrokes are lost (a guest's first words vanish) and, worse,
  //    focus stays on the "New note" button so Space/Enter re-fire it and spawn
  //    a run of empty notes.
  //  - keyboard note switching asked for it (E1: editorFocusRequest), so the
  //    user can type straight away.
  // We wait for the lazy Milkdown editor to mount, then focus its contenteditable.
  // Focus + selection only — content is never touched, so opening stays a
  // non-edit (see decideEditorChange).
  const newNoteId = useNotesStore((s) => s.newNoteId);
  const focusRequest = useNotesStore((s) =>
    s.editorFocusRequest?.noteId === note.id ? s.editorFocusRequest : null,
  );
  const focusedNewNoteRef = useRef<string | null>(null);
  useEffect(() => {
    if (isHydrating || viewMode !== "rendered") return;
    const forNewNote = note.id === newNoteId && focusedNewNoteRef.current !== note.id;
    if (!forNewNote && !focusRequest) return;
    let cancelled = false;
    let tries = 0;
    const done = () => {
      if (forNewNote) focusedNewNoteRef.current = note.id;
      if (focusRequest) useNotesStore.getState().clearEditorFocusRequest(focusRequest.nonce);
    };
    const tryFocus = () => {
      if (cancelled) return;
      // A switch request can wait out the mount/hydration; if a modal opened
      // or the user moved into another text field meanwhile, don't steal focus.
      if (focusRequest && !forNewNote && !decideNoteSwitch(readNoteSwitchContext()).focusEditor) {
        done();
        return;
      }
      const host = scrollRef?.current;
      const el = host?.querySelector<HTMLElement>('.ProseMirror, [contenteditable="true"]');
      if (el) {
        done();
        el.focus();
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        // Keys typed while the editor was being swapped (leaving collaboration).
        replayHeldKeys();
        return;
      }
      // (A remount after leaving collaboration loads the editor afresh: give it time.)
      if (tries++ < 120) requestAnimationFrame(tryFocus);
      else done();
    };
    requestAnimationFrame(tryFocus);
    return () => { cancelled = true; };
  }, [note.id, newNoteId, focusRequest, isHydrating, viewMode, scrollRef, editorRemountKey]);

  // Reopen a note where it was scrolled to (this device; utils/note-scroll.ts).
  // Restored once the editor has content tall enough, saved as the reader scrolls.
  useEffect(() => {
    const host = scrollRef?.current;
    if (!host || isHydrating) return;
    const id = note.id;
    let cancelled = false;
    const target = readNoteScroll(id);
    let tries = 0;
    let restoring = target !== null;
    const restore = () => {
      if (cancelled || target === null) return;
      if (host.scrollHeight - host.clientHeight >= target || tries++ > 40) {
        host.scrollTop = target;
        restoring = false;
        return;
      }
      requestAnimationFrame(restore);
    };
    if (target !== null) requestAnimationFrame(restore);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (restoring) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => writeNoteScroll(id, host.scrollTop), 300);
    };
    host.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelled = true;
      host.removeEventListener("scroll", onScroll);
      if (timer) {
        clearTimeout(timer);
        writeNoteScroll(id, host.scrollTop);
      }
    };
  }, [note.id, isHydrating, scrollRef]);

  const handleTitleBlur = useCallback(() => {
    if (title !== note.title) {
      notesOperations.saveNoteTitle?.(note.id, title);
      announceNoteTitle({ noteId: note.id, title });
    }
  }, [title, note.id, note.title, notesOperations]);

  const handleTitleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        (e.target as HTMLTextAreaElement).blur();
      }
    },
    [],
  );

  const handleGoalSave = useCallback(() => {
    const target = parseInt(goalInput) || 0;
    setGoalTarget(target);
    saveAsOwner(note.id, content, target, goalType);
  }, [goalInput, note.id, content, goalType, saveAsOwner]);

  const isNoteEmpty = !content || content.trim() === "";

  const isWide = wideDefault || noteWide;
  const wideLevel: WideLevel = wideDefault ? "all" : noteWide ? "one" : "off";
  const wideTooltip =
    wideLevel === "all"
      ? "Wide view: all notes (click to turn off)"
      : wideLevel === "one"
        ? "Wide view: this note (click for all notes)"
        : "Wide view: off (click to widen this note)";

  // Cycle: off -> this note -> all notes -> off. Turning everything off also
  // clears this note's override so it lands genuinely off; other notes' overrides
  // are preserved (ignored while "all" is on, restored when it turns off).
  const cycleWide = useCallback(() => {
    if (wideDefault) {
      writeWideDefault(false);
      writeWideOverride(note.id, false);
      setWideDefault(false);
      setNoteWide(false);
    } else if (noteWide) {
      writeWideDefault(true);
      setWideDefault(true);
    } else {
      writeWideOverride(note.id, true);
      setNoteWide(true);
    }
  }, [wideDefault, noteWide, note.id]);

  // Toggle between the rendered (Milkdown) editor and a raw markdown textarea.
  const toggleViewMode = useCallback(() => {
    setViewMode((prev) => {
      if (prev === "rendered") {
        // Entering source: show markdown, never stored HTML from legacy notes.
        if (
          contentFormat !== "markdown" &&
          /<[a-z][\s\S]*>/i.test(content.trim())
        ) {
          setContent(htmlToMarkdown(content));
          setContentFormat("markdown");
        }
        return "source";
      }
      // Returning to rendered: remount the editor with the edited source.
      setEditorRemountKey((k) => k + 1);
      return "rendered";
    });
  }, [content, contentFormat]);

  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      setIsImporting(true);
      try {
        const { imported, rejected } = await readImportableFiles(files);

        if (imported.length === 0) {
          toast.showError(
            rejected.length
              ? "Only .txt and .md files under 2 MB can be opened."
              : "No files to open.",
          );
          return;
        }

        // Fill the current note in place only when it's empty; otherwise every
        // imported file becomes its own new note (never overwrite existing text).
        const fillCurrent = !content || content.trim() === "";
        let startIdx = 0;

        if (fillCurrent) {
          const first = imported[0];
          startIdx = 1;
          if (first.title && first.title !== note.title) {
            renameTitle(first.title);
            notesOperations.saveNoteTitle?.(note.id, first.title);
          }
          setContent(first.content);
          setContentFormat("markdown");
          await saveContent(first.content);
          // Editor reads content only on mount — remount it to show the import.
          setEditorRemountKey((k) => k + 1);
        }

        for (let i = startIdx; i < imported.length; i++) {
          await notesOperations.addNote(imported[i].content, imported[i].title);
        }

        const opened = imported.length;
        const skipped = rejected.length
          ? ` · ${rejected.length} skipped (only .txt/.md under 2 MB)`
          : "";
        toast.showSuccess(
          `Opened ${opened} file${opened === 1 ? "" : "s"}${skipped}`,
        );
      } finally {
        setIsImporting(false);
      }
    },
    [content, note.id, note.title, notesOperations, renameTitle, saveContent, toast],
  );

  // Native, capture-phase drag listeners so file drops are handled here and
  // never reach ProseMirror's own drop handling.
  const handleImportRef = useRef(handleImportFiles);
  handleImportRef.current = handleImportFiles;

  useEffect(() => {
    const el = dropZoneRef.current;
    if (!el) return;

    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types || []).includes("Files");

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setIsDraggingFile(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setIsDraggingFile(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      const related = e.relatedTarget as Node | null;
      if (related && el.contains(related)) return; // moved within the zone
      setIsDraggingFile(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setIsDraggingFile(false);
      if (e.dataTransfer?.files?.length) {
        handleImportRef.current(e.dataTransfer.files);
      }
    };

    el.addEventListener("dragenter", onDragEnter, true);
    el.addEventListener("dragover", onDragOver, true);
    el.addEventListener("dragleave", onDragLeave, true);
    el.addEventListener("drop", onDrop, true);
    return () => {
      el.removeEventListener("dragenter", onDragEnter, true);
      el.removeEventListener("dragover", onDragOver, true);
      el.removeEventListener("dragleave", onDragLeave, true);
      el.removeEventListener("drop", onDrop, true);
    };
  }, []);

  // ── Note command menu (Ctrl+Shift+M) ─────────────────────────────────────
  const moveNoteToNotebook = useCallback(
    async (notebookId: string | null) => {
      if (notebookId === note.notebookId) return;
      const { optimisticUpdateNote, recalculateNotebookCounts } = useNotesStore.getState();
      optimisticUpdateNote(note.id, { notebookId });
      try {
        const result = await assignNoteToNotebook(note.id, notebookId);
        if (result.success) recalculateNotebookCounts();
        else optimisticUpdateNote(note.id, { notebookId: note.notebookId });
      } catch {
        optimisticUpdateNote(note.id, { notebookId: note.notebookId });
      }
    },
    [note.id, note.notebookId],
  );

  const createNotebookAndMove = useCallback(
    async (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      try {
        const result = await createNotebook({
          name: trimmed,
          coverType: DEFAULT_COVER_TYPE,
          coverValue: DEFAULT_COVER_VALUE,
        });
        if (result.success && result.notebook) {
          useNotesStore.getState().addNotebook(result.notebook);
          await moveNoteToNotebook(result.notebook.id);
          toast.showSuccess(`Created “${trimmed}” and moved note here`);
        } else {
          toast.showError(result.error || "Couldn't create notebook");
        }
      } catch {
        toast.showError("Couldn't create notebook");
      }
    },
    [moveNoteToNotebook, toast],
  );

  const noteCreatedAt: string | null = (note as any).created_at ?? null;
  const commandPage = useMemo<CommandPage>(() => {
    const canOrganize = isAuthenticated && notebooks.length > 0;

    const movePage: CommandPage = {
      title: "Move to notebook",
      placeholder: "Search or create a notebook…",
      onCreate: createNotebookAndMove,
      createLabel: (q) => `Create “${q}” and move here`,
      groups: [
        {
          id: "remove",
          items: [
            {
              id: "nb-none",
              label: "Remove from notebook",
              icon: <IconFileOff size={16} />,
              disabled: !note.notebookId,
              perform: () => moveNoteToNotebook(null),
            },
          ],
        },
        {
          id: "notebooks",
          heading: "Notebooks",
          items: getSortedNotebookTree(notebooks, note.notebookId).map(
            ({ notebook, isCurrent }) => {
              const parent = notebook.parentId
                ? notebooks.find((nb) => nb.id === notebook.parentId)?.name
                : undefined;
              return {
                id: `nb-${notebook.id}`,
                label: notebook.name,
                prefix: parent,
                keywords: parent,
                icon: (
                  <span
                    className="w-4 h-4 rounded-[var(--radius-sm)] block ring-1 ring-inset ring-[var(--color-border-secondary)]"
                    style={getCoverPreviewStyle(notebook.coverType, notebook.coverValue)}
                  />
                ),
                disabled: isCurrent,
                trailing: isCurrent ? (
                  <IconCheck size={16} className="text-[var(--color-accent)] flex-none" />
                ) : undefined,
                perform: () => moveNoteToNotebook(notebook.id),
              };
            },
          ),
        },
      ],
    };

    const exportData = {
      title,
      content,
      contentFormat,
      createdAt: noteCreatedAt,
      updatedAt: note.updatedAt ?? null,
    };
    const exportPage: CommandPage = {
      title: "Export note",
      placeholder: "Choose a format…",
      groups: [
        {
          id: "formats",
          items: EXPORT_FORMATS.map((f) => ({
            id: `exp-${f.format}`,
            label: f.label,
            icon: <IconFileText size={16} />,
            perform: () => exportNote(exportData, f.format),
          })),
        },
      ],
    };

    const currentNotebookName = note.notebookId
      ? notebooks.find((nb) => nb.id === note.notebookId)?.name
      : undefined;

    return {
      title: "Note actions",
      placeholder: "Search actions…",
      groups: [
        {
          id: "view",
          items: [
            {
              id: "source",
              label: viewMode === "rendered" ? "View markdown source" : "View formatted",
              keywords: "markdown source raw code formatted view",
              icon: <IconMarkdown size={16} />,
              perform: () => toggleViewMode(),
            },
            {
              id: "formatting-help",
              label: "Formatting help",
              keywords: "help formatting markdown shortcuts guide",
              icon: <IconHelp size={16} />,
              perform: () => setShowHelp(true),
            },
            ...(isAuthenticated
              ? [
                  {
                    id: "history",
                    label: "Version history",
                    keywords: "version history revisions restore",
                    icon: <IconHistory size={16} />,
                    perform: () => setShowVersions(true),
                  },
                ]
              : []),
            {
              id: "import",
              label: "Open a .txt or .md file",
              keywords: "import open file txt md upload",
              icon: <IconFileImport size={16} />,
              perform: () => fileInputRef.current?.click(),
            },
          ],
        },
        {
          id: "actions",
          items: [
            {
              id: "pin",
              label: note.isPinned ? "Unpin note" : "Pin note",
              keywords: "pin favourite",
              icon: <IconPin size={16} />,
              perform: () => notesOperations.updatePinStatus(note.id, !note.isPinned),
            },
            // "Make private/public" (the isPrivate flag) is hidden until the
            // published-notes feature ships — today it only tints the note and
            // doesn't control access (sharing does). The data + action are kept
            // for when that feature lands. (F2)
            {
              id: "print",
              label: "Print / Save as PDF",
              keywords: "print pdf",
              icon: <IconPrinter size={16} />,
              perform: () => window.print(),
            },
            {
              id: "export",
              label: "Export to",
              keywords: "export download md mdx txt html json xml",
              icon: <IconFileExport size={16} />,
              submenu: exportPage,
            },
            // Move between on-device (Local/Redis) and synced (Cloud/Supabase)
            // storage. Cloud requires an account, so only offer "Move to Cloud"
            // when signed in; a Cloud note can always drop back to Local.
            ...(note.source === "supabase" || isAuthenticated
              ? [
                  {
                    id: "move-source",
                    label: note.source === "supabase" ? "Move to Local" : "Move to Cloud",
                    description:
                      note.source === "supabase"
                        ? "Store on this device only"
                        : "Sync across your devices",
                    keywords: "move local cloud device sync transfer storage",
                    icon:
                      note.source === "supabase" ? (
                        <IconDeviceDesktop size={16} />
                      ) : (
                        <IconCloud size={16} />
                      ),
                    perform: () =>
                      notesOperations.transferNote(
                        note.id,
                        note.source === "supabase" ? "redis" : "supabase",
                      ),
                  },
                ]
              : []),
          ],
        },
        ...(canOrganize
          ? [
              {
                id: "organize",
                items: [
                  {
                    id: "move",
                    label: "Move to notebook",
                    description: currentNotebookName
                      ? `In ${currentNotebookName}`
                      : "Not in a notebook",
                    keywords: "move notebook folder organize",
                    icon: <IconNotebook size={16} />,
                    submenu: movePage,
                  },
                ],
              },
            ]
          : []),
        {
          id: "danger",
          items: [
            {
              id: "delete",
              label: "Delete note",
              keywords: "delete remove trash",
              icon: <IconTrash size={16} />,
              destructive: true,
              perform: () => setShowDeleteConfirm(true),
            },
          ],
        },
      ],
    };
  }, [
    isAuthenticated,
    notebooks,
    note.id,
    note.source,
    note.notebookId,
    note.isPinned,
    note.updatedAt,
    noteCreatedAt,
    notesOperations,
    moveNoteToNotebook,
    createNotebookAndMove,
    title,
    content,
    contentFormat,
    viewMode,
    toggleViewMode,
  ]);

  // Ctrl/Cmd+Shift+M toggles the note command menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "m" || e.key === "M")) {
        // In split view two editors are mounted — only the active note responds,
        // so the shortcut doesn't open two palettes at once.
        if (useNotesStore.getState().activeNoteId !== note.id) return;
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [note.id]);

  return (
    <div className="flex-1 flex h-full overflow-hidden">
     <div className={`flex-1 flex flex-col overflow-hidden min-w-0 ${noteIsShared ? "border border-[var(--color-accent-fill)]" : ""}`}>
      {/* Editor top bar — shared chrome via NoteActionBar (owner context). */}
      <NoteActionBar
        isShared={noteIsShared}
        className="print:hidden hidden md:flex"
        presence={noteIsShared && presence.length > 0 ? <PresenceStack users={presence} /> : undefined}
        left={
          <div className="flex items-center gap-2">
            <span className="px-1.5 py-0.5 rounded-[var(--radius-5)] bg-[var(--color-raised-soft)] text-label text-[var(--color-ink-4)]">
              {noteSource === "supabase" ? "Cloud" : "Local"}
            </span>
            {isSaving && (
              <span className="text-meta text-[var(--color-ink-4)] animate-pulse-subtle">Saving…</span>
            )}
          </div>
        }
        onHelp={() => setShowHelp(true)}
        onHistory={isAuthenticated ? () => setShowVersions(true) : undefined}
        wide={{ isWide, tooltip: wideTooltip, onCycle: cycleWide, label: wideLevel === "all" ? "All" : undefined }}
        markdown={{ viewMode, onToggle: toggleViewMode }}
        extras={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept={IMPORT_ACCEPT}
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleImportFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              title="Open a .txt or .md file"
              className={`flex w-8 ${barButtonClass(noteIsShared)}`}
            >
              <IconFileImport size={16} />
            </button>
            {onChangeSplitNote && (
              <button
                onClick={onChangeSplitNote}
                title="Change note"
                className={`flex w-8 ${barButtonClass(noteIsShared)}`}
              >
                <IconSelector size={16} />
              </button>
            )}
            {onToggleSplit && (
              <button
                onClick={onToggleSplit}
                title="Split view"
                className={`flex w-8 ${barButtonClass(noteIsShared)}`}
              >
                <IconLayoutColumns size={16} />
              </button>
            )}
            {isAuthenticated && noteSource === "supabase" && (
              <TagPicker noteId={note.id} />
            )}
            {isAuthenticated && (
              <ShareNoteButton
                noteId={note.id}
                noteTitle={title}
                noteSource={noteSource}
                isPrivate={note.isPrivate}
                isAuthenticated={isAuthenticated}
                userId={userId}
              />
            )}
          </>
        }
        overflow={
          <button
            onClick={() => setCommandOpen(true)}
            title={`Actions (${shortcutLabel("Mod", "Shift", "M")})`}
            className={`flex w-8 ${barButtonClass(noteIsShared)}`}
          >
            <IconDots size={16} />
          </button>
        }
      />

      <CommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        page={commandPage}
      />

      {/* Delete confirmation */}
      <ConfirmModal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={() => {
          notesOperations.deleteNote(note.id);
          setShowDeleteConfirm(false);
        }}
        title="Delete note"
        message={`Are you sure you want to delete "${title}"? This can't be undone.`}
        confirmText="Delete"
        destructive
      />

      {/* Content region below the bar — a ROW so chat shares space with the note
          on desktop (the note part shrinks); relative so the chat handle spans
          from here to the bottom. */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
      {/* Note part — shrinks when the chat column opens beside it on desktop. */}
      <div className="flex-1 flex flex-col min-w-0">
      {/* Editor area */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto scrollbar-thin">
        <div className={`mx-auto px-4 md:px-8 py-6 min-h-full flex flex-col transition-[max-width] duration-[var(--duration-slow)] ${isWide ? "max-w-none" : "max-w-[var(--content-width)]"}`}>
          {/* Title — textarea so long titles wrap instead of truncating */}
          <textarea
            ref={titleInputRef}
            data-note-title
            rows={1}
            value={title}
            onChange={(e) => { renameTitle(e.target.value); autoGrowTitle(e.target); }}
            onBlur={handleTitleBlur}
            onKeyDown={handleTitleKeyDown}
            placeholder="Untitled"
            className="w-full resize-none overflow-hidden font-[family-name:var(--font-editor)] text-[32px] md:text-[46px] leading-[1.1] font-medium tracking-[-0.015em] text-[var(--color-ink)] placeholder:text-[var(--color-ink-6)] bg-transparent border-none outline-none mb-1"
          />

          {/* Notebook pill + stats */}
          <div className="print:hidden flex items-center gap-2 flex-wrap">
            {notebook && (
              <button
                onClick={() => {
                  const s = useNotesStore.getState();
                  s.setActiveNotebookId(notebook.id);
                  s.setSidebarOpen(true);
                  window.dispatchEvent(new Event("justnoted:show-notes"));
                }}
                title={`Go to ${notebook.name}`}
                className="inline-flex items-center gap-1 px-1.5 py-px text-label rounded-[var(--radius-5)] bg-[var(--color-raised-soft)] text-[var(--color-ink-3)] hover:text-[var(--color-accent-text)] transition-colors"
              >
                <IconNotebook size={9} className="shrink-0" />
                {notebook.name}
              </button>
            )}
            {assignedTags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex items-center px-1.5 py-px text-label rounded-full"
                style={{ backgroundColor: tag.color + "20", color: tag.color }}
              >
                {tag.name}
              </span>
            ))}
            <span className="text-meta font-[family-name:var(--font-meta)] text-[var(--color-ink-5)]">
              <span title={`${wordCount} words`}>{wordCount}w</span> · <span title={`${charCount} characters`}>{charCount}c</span> · <span title="Estimated reading time">{readingTime}</span> ·{" "}
              <button
                onClick={() => setShowPagePicker((s) => !s)}
                className="underline decoration-dotted underline-offset-2 hover:text-[var(--color-ink-3)] transition-colors"
              >
                {pageEstimate}
              </button>
              {" "}·{" "}
              <button
                onClick={() => setShowGoalPicker((s) => !s)}
                className="underline decoration-dotted underline-offset-2 hover:text-[var(--color-ink-3)] transition-colors"
              >
                {goalTarget > 0 ? `${Math.round(progressPercentage)}% of ${goalTarget} ${goalType}` : "set goal"}
              </button>
              {" "}·{" "}
              <span data-testid="save-status">
              {locked ? (
                <span className="text-[var(--color-ink-4)]" title="Reconciling your notes with the server…">Syncing your notes…</span>
              ) : editingElsewhere ? (
                <span className="text-[var(--color-ink-4)]" title="This note is open in another tab. Edit it there, or close it there to edit here. This tab follows along.">Editing in another tab</span>
              ) : timedOut ? (
                // The 5s load-lock timed out: the editor is unlocked so you can
                // type on your cached copy, but this is slowness, not a failure —
                // keep "Syncing…" until it finishes or genuinely fails (F1).
                <span className="text-[var(--color-ink-4)]" title="Still syncing. You can edit now; your changes save as soon as it finishes.">Syncing…</span>
              ) : syncProblem ? (
                <span className="text-[var(--color-warn)]" title="You're connected, but syncing is failing. Your changes are safe on this device and will sync once it clears.">Sync problem</span>
              ) : saveState === "error" ? (
                <span className="text-[var(--color-warn)]" title="Your last edit hasn't been saved yet. It's queued and will retry.">Not saved</span>
              ) : saveState === "saving" || saveState === "dirty" || saveState === "retrying" ? (
                <span className="text-[var(--color-ink-4)]">Saving…</span>
              ) : noteSource === "supabase" ? (
                <span className="text-[var(--color-accent-text)]">Synced</span>
              ) : (
                <span className="text-[var(--color-ink-4)]">Saved</span>
              )}
              </span>
            </span>
            {goalTarget > 0 && (
              <span
                className="inline-block h-[3px] rounded-full bg-[var(--color-hairline)] overflow-hidden"
                style={{ width: 64 }}
              >
                <span
                  className="block h-full rounded-full bg-[var(--color-accent-fill)] transition-all duration-300"
                  style={{ width: `${Math.min(progressPercentage, 100)}%` }}
                />
              </span>
            )}
          </div>

          {/* Page size — modal */}
          <Modal open={showPagePicker} onClose={() => setShowPagePicker(false)} title="Page size" size="sm">
            <div className="flex flex-col gap-2">
              {(["novel", "a4", "a5"] as const).map((fmt) => (
                <button
                  key={fmt}
                  onClick={() => { setPageFormat(fmt); setShowPagePicker(false); }}
                  className={`w-full text-left px-3 py-2.5 rounded-[var(--radius-8)] text-[13.5px] transition-colors border ${
                    pageFormat === fmt
                      ? "bg-[var(--color-accent-tint)] border-[var(--color-accent-tint-border)] text-[var(--color-accent-text)]"
                      : "border-[var(--color-hairline)] text-[var(--color-ink-2)] hover:bg-[var(--color-raised-soft)]"
                  }`}
                >
                  {fmt === "novel" ? "Novel" : fmt.toUpperCase()}
                </button>
              ))}
            </div>
          </Modal>

          {/* Writing goal — modal */}
          <Modal open={showGoalPicker} onClose={() => setShowGoalPicker(false)} title="Writing goal" size="sm">
            <div className="flex flex-col gap-3">
              <input
                type="text"
                inputMode="numeric"
                placeholder="e.g. 50000"
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value.replace(/[^0-9]/g, ""))}
                onKeyDown={(e) => { if (e.key === "Enter") { handleGoalSave(); setShowGoalPicker(false); } }}
                autoFocus
                className="w-full h-10 px-3 text-[14px] bg-[var(--color-raised)] border border-[var(--color-border-control)] rounded-[var(--radius-8)] text-[var(--color-ink)] placeholder:text-[var(--color-ink-5)] focus:border-[var(--color-accent-tint-border)] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                {(["words", "characters"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      const target = parseInt(goalInput) || 0;
                      setGoalTarget(target);
                      setGoalType(t);
                      saveAsOwner(note.id, content, target, t);
                      setShowGoalPicker(false);
                    }}
                    className={`px-3 py-2 rounded-[var(--radius-8)] text-[13px] font-medium capitalize transition-colors border ${
                      goalType === t
                        ? "bg-[var(--color-accent-tint)] border-[var(--color-accent-tint-border)] text-[var(--color-accent-text)]"
                        : "border-[var(--color-hairline)] text-[var(--color-ink-2)] hover:bg-[var(--color-raised-soft)]"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <button
                onClick={() => { setShowGoalPicker(false); setShowGoalSuggestions(true); }}
                className="self-start text-[12.5px] text-[var(--color-accent-text)] hover:text-[var(--color-accent-deep)] underline decoration-dotted underline-offset-2 transition-colors"
              >
                Need suggestions?
              </button>
            </div>
          </Modal>

          {/* Content editor — grows to fill the remaining height */}
          <div
            ref={dropZoneRef}
            aria-busy={locked}
            className={`jn-droppable relative flex-1 flex flex-col transition-opacity duration-200 ${
              locked ? "pointer-events-none select-none" : ""
            } ${locked && showSyncingNotice ? "opacity-60" : "opacity-100"}`}
          >
            {/* Lock status (c+d) lives in the meta line under the title (above),
                so it never covers the note text and uses no spinner. The editor
                just fades to ~60% while locked. */}
            {isDraggingFile && (
              <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--color-accent)] bg-[var(--color-accent-subtle)]">
                <div className="flex flex-col items-center gap-1.5 text-[var(--color-accent)]">
                  <IconFileImport size={26} />
                  <span className="text-sm font-medium">
                    {isNoteEmpty
                      ? "Drop to open in this note"
                      : "Drop to open as a new note"}
                  </span>
                  <span className="text-meta opacity-70">.txt or .md</span>
                </div>
              </div>
            )}
            {isImporting && (
              <div className="absolute inset-0 z-20 flex items-center justify-center rounded-[var(--radius-lg)] bg-[var(--color-bg-primary)]/70 backdrop-blur-[1px]">
                <div className="flex items-center gap-2 text-[var(--color-text-secondary)]">
                  <span className="size-4 rounded-full border-2 border-[var(--color-border-primary)] border-t-[var(--color-accent)] animate-spin" />
                  <span className="text-sm font-medium">Opening file…</span>
                </div>
              </div>
            )}
            {syncBar !== "hidden" && (
              <div
                className={`absolute top-0 left-0 right-0 z-20 flex items-center gap-2 px-1 pointer-events-none transition-opacity duration-200 ${
                  syncBar === "hiding" ? "opacity-0" : "opacity-100"
                }`}
              >
                <span className="h-[2px] flex-1 rounded-full bg-[var(--color-accent-subtle)] overflow-hidden">
                  <span
                    className="block h-full rounded-full bg-[var(--color-accent-fill)]"
                    style={{
                      width: `${syncFill}%`,
                      transition: `width ${syncBar === "loading" ? 1200 : 300}ms ease-out`,
                    }}
                  />
                </span>
                <span className="text-label font-[family-name:var(--font-meta)] uppercase tracking-wider text-[var(--color-ink-5)]">
                  {syncBar === "loading" ? "Syncing" : "Synced"}
                </span>
              </div>
            )}
            {viewMode === "source" ? (
              <textarea
                value={content}
                onChange={(e) => {
                  markEditorInput();
                  handleContentChange(e.target.value);
                }}
                readOnly={readOnly}
                spellCheck={false}
                placeholder="# Markdown source"
                className="flex-1 w-full resize-none bg-transparent border-none outline-none font-mono text-sm leading-relaxed text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)]"
              />
            ) : (
              <LazyTextBlock
                key={`${note.id}-${editorRemountKey}-${collabConfig ? "c" : "n"}`}
                noteId={note.id}
                value={content}
                contentFormat={contentFormat}
                onChange={handleContentChange}
                onReady={handleEditorReady}
                onUserInput={markEditorInput}
                flushRef={editorFlushRef}
                readOnly={readOnly}
                distractionFreeMode
                placeholder="Start writing..."
                className="flex-1 flex flex-col overflow-visible"
                toolbarContainer={toolbarSlot}
                collab={collabConfig ?? undefined}
              />
            )}
          </div>
        </div>
      </div>

      {/* Full-width formatting bar, docked below the scroll area (never overlaps
          the note text). The Milkdown editor portals its toolbar in here. */}
      <div ref={setToolbarSlot} className="shrink-0 empty:hidden" />
      </div>{/* /note part */}

      {isAuthenticated && chatAvailable && <ChatDrawer noteId={note.id} enabled />}
      </div>{/* /content region */}

      {/* Formatting help modal */}
      <Modal open={showHelp} onClose={() => setShowHelp(false)} title="Formatting" size="sm">
        <div className="space-y-0.5 text-xs">
          <p className="text-meta text-[var(--color-text-tertiary)] mb-3">
            Select text to show the formatting toolbar. You can also type markdown directly:
          </p>
          {[
            ["**bold**", "Bold text"],
            ["*italic*", "Italic text"],
            ["~~strikethrough~~", "Strikethrough"],
            ["`code`", "Inline code"],
            ["# Heading 1", "Large heading"],
            ["## Heading 2", "Medium heading"],
            ["### Heading 3", "Small heading"],
            ["- item", "Bullet list"],
            ["1. item", "Numbered list"],
            ["- [ ] task", "Task / checkbox"],
            ["- [x] done", "Completed task"],
            ["> quote", "Blockquote"],
            ["```", "Code block"],
            ["---", "Horizontal rule"],
            ["[text](url)", "Link"],
            ["![alt](url)", "Image"],
          ].map(([syntax, desc]) => (
            <div key={syntax} className="flex items-center justify-between py-1.5 border-b border-[var(--color-border-secondary)] last:border-0">
              <code className="px-1.5 py-0.5 bg-[var(--color-bg-tertiary)] rounded-[var(--radius-sm)] text-meta font-mono text-[var(--color-text-secondary)]">
                {syntax}
              </code>
              <span className="text-[var(--color-text-tertiary)]">{desc}</span>
            </div>
          ))}
          <p className="text-meta text-[var(--color-text-tertiary)] pt-3">
            Keyboard: <kbd className="px-1 py-px bg-[var(--color-bg-tertiary)] rounded text-label font-mono"><Shortcut keys={["Mod", "B"]} /></kbd> bold · <kbd className="px-1 py-px bg-[var(--color-bg-tertiary)] rounded text-label font-mono"><Shortcut keys={["Mod", "I"]} /></kbd> italic · <kbd className="px-1 py-px bg-[var(--color-bg-tertiary)] rounded text-label font-mono"><Shortcut keys={["Mod", "Z"]} /></kbd> undo
          </p>
        </div>
      </Modal>

      {/* Goal suggestions */}
      <GoalSuggestionsModal
        open={showGoalSuggestions}
        onClose={() => setShowGoalSuggestions(false)}
        onSelect={(value, type) => {
          setGoalInput(String(value));
          setGoalTarget(value);
          setGoalType(type);
          saveAsOwner(note.id, content, value, type);
          setShowGoalPicker(false);
        }}
      />

      {/* Version history */}
      <VersionHistoryPanel
        noteId={note.id}
        open={showVersions}
        onClose={() => setShowVersions(false)}
        onRestore={(restoredContent, restoredTitle) => {
          if (editingElsewhereRef.current) return; // read-only here: restore in the owning tab
          renameTitle(restoredTitle);
          // An edit like any other: the autosave uploads it on our base version.
          replaceContent(restoredContent);
          notesOperations.saveNoteTitle?.(note.id, restoredTitle);
        }}
      />
     </div>
    </div>
  );
}
