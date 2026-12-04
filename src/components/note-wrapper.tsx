"use client";

import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

import Sidebar from "@/components/sidebar";
import ActiveNoteEditor, { NoteEditor } from "@/components/active-note-editor";
import NotePicker from "@/components/notes/note-picker";
import { MobileTabBar, MobileEditorNav, MobileFab, type MobileTab } from "@/components/mobile-chrome";
import { MobileAccountDrawer } from "@/components/mobile-account-drawer";
import { SignedOutNotice } from "@/components/signed-out-notice";
import HelpModal from "@/components/help-modal";
import SearchModal from "@/components/search-modal";
import TrashView from "@/components/trash-view";
import NotificationsView from "@/components/notifications-view";
import NotebookBreadcrumb from "@/components/notebook-breadcrumb";
import SharedNoteInline from "@/components/shared-note-inline";
import NotebooksGrid from "@/components/notebooks-grid";
import NotebookView from "@/components/notebook-view";
import SettingsView from "@/components/settings-view";
import AccountDeletionGate from "@/components/account-deletion-gate";
import AdminView from "@/components/admin-view";
import { readEditorFont, applyEditorFont, readEditorFontSize, applyEditorFontSize } from "@/utils/editor-font";
import { captureCurrentAccount, SWITCH_MARKER_KEY, type SwitchMarker } from "@/utils/accounts";
import { AccountSwitchTransition } from "@/components/account-switch-modal";
import { createClient } from "@/utils/supabase/client";
import { currentAccount, readPlace, sharedToRestore, writePlace } from "@/utils/account-place";
import { bootOnOpen } from "@/utils/startup-pref";
import NotebookModal from "@/components/notebook-modal";
import UndoDeleteToast from "@/components/ui/undo-toast";
import OfflineIndicator from "@/components/ui/offline-indicator";
import { updateNotebook, deleteNotebook } from "@/app/actions/notebookActions";
import { uploadNotebookCover } from "@/utils/storage/cover-upload";
import { CoverType } from "@/types/notebook";

import { CombinedNote } from "@/types/combined-notes";
import { NotesErrorBoundary } from "@/components/error-boundary";
import { useNotesSync } from "@/hooks/use-notes-sync";
import { useNotesOperations } from "@/hooks/use-notes-operations";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useNotesStore } from "@/stores/notes-store";
import { useNotifications } from "@/hooks/use-notifications";
import { SkipLinks } from "@/hooks/use-accessibility";

export default function NoteWrapper({ mainSlot }: { mainSlot?: React.ReactNode }) {
  const {
    userId,
    isAuthenticated,
    refreshNotes,
    registerNoteFlush,
    unregisterNoteFlush,
    noteFlushFunctions,
  } = useNotesSync();

  // B7: account-switch hand-off gate. switchToAccount leaves a marker in
  // sessionStorage before the reload; keep the full-screen "Switching…" screen up
  // until the new account's notes have synced (hasServerSynced), so the user never
  // sees the previous account's notes flash or an empty shell mid-load.
  const hasServerSynced = useNotesStore((s) => s.hasServerSynced);
  const [switchMarker, setSwitchMarker] = useState<SwitchMarker | null>(null);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(SWITCH_MARKER_KEY);
      if (raw) setSwitchMarker(JSON.parse(raw) as SwitchMarker);
    } catch {}
  }, []);
  useEffect(() => {
    if (!switchMarker) return;
    const clear = () => {
      try { sessionStorage.removeItem(SWITCH_MARKER_KEY); } catch {}
      setSwitchMarker(null);
    };
    if (hasServerSynced) { clear(); return; }
    // Safety net: the hydration lock itself resolves within ~5s even offline, but
    // never hold the gate indefinitely if that signal is missed.
    const t = setTimeout(clear, 8000);
    return () => clearTimeout(t);
  }, [switchMarker, hasServerSynced]);

  const notesOperations = useNotesOperations(
    userId,
    isAuthenticated,
    refreshNotes,
    noteFlushFunctions,
  );

  const sidebarOpen = useNotesStore((s) => s.sidebarOpen);
  const toggleSidebar = useNotesStore((s) => s.toggleSidebar);
  const setSidebarOpen = useNotesStore((s) => s.setSidebarOpen);
  const activeNoteId = useNotesStore((s) => s.activeNoteId);
  const notes = useNotesStore((s) => s.notes);
  const updateNotebookInStore = useNotesStore((s) => s.updateNotebook);
  const removeNotebook = useNotesStore((s) => s.removeNotebook);
  const recalculateNotebookCounts = useNotesStore((s) => s.recalculateNotebookCounts);

  const activeNotebook = useNotesStore((state) => {
    const { activeNotebookId, notebooks } = state;
    if (!activeNotebookId || activeNotebookId === "loose") return null;
    return notebooks.find((n) => n.id === activeNotebookId) || null;
  });

  // Notebook modal
  const [showNotebookModal, setShowNotebookModal] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  // Read-only shared note open in the main area (by shortcode)
  const [sharedShortcode, setSharedShortcode] = useState<string | null>(null);
  // Set by openSharedFromNotification; the /n/ route sync applies it once the
  // navigation lands (switch the rail + sidebar to Shared; on a phone, leave
  // the full-width list closed so the opened note shows).
  const revealSharedRef = useRef<{ shortcode: string; narrow: boolean } | null>(null);
  // Split view beside a shared note: one of the viewer's OWN notes (store id),
  // "pick" to choose, or null. Desktop only.
  const [sharedSplitNoteId, setSharedSplitNoteId] = useState<string | null>(null);
  // Notebooks cover grid (Level 1, /notebooks) open in the main area
  const [showNotebooksGrid, setShowNotebooksGrid] = useState(false);
  // Single notebook view (Level 2, /notebooks/:id) — the id, or null.
  const [notebookViewId, setNotebookViewId] = useState<string | null>(null);
  // Public routed views (Pricing, Roadmap, the-how, the-what, Tools) are
  // SERVER-rendered and arrive via `mainSlot`; NoteWrapper just renders the slot
  // on those routes (see publicRouted below) — no per-view client state.
  // Admin dashboard (role >= 10), opened from the rail.
  const [showAdmin, setShowAdmin] = useState(false);
  // Mobile "You" account drawer (bottom sheet).
  const [showAccountDrawer, setShowAccountDrawer] = useState(false);
  // In-shell settings view open in the main area
  const [showSettings, setShowSettings] = useState(false);
  // Notifications open as a main-area view (not a sidebar panel). A single
  // useNotifications() instance feeds both this view and the rail's unread
  // badge (passed down to the sidebar).
  const [showNotifications, setShowNotifications] = useState(false);
  const notif = useNotifications(isAuthenticated);
  // Deep-link target section for Settings (e.g. from an upgrade upsell).
  const [settingsSection, setSettingsSection] = useState<string | undefined>(undefined);
  // Which bottom-tab is highlighted on mobile (design surface 08).
  const [mobileTab, setMobileTab] = useState<MobileTab>("notes");

  // Route-driven views: /roadmap, /settings, /admin each have their own URL, and
  // NoteWrapper lives in the (app) layout so it persists across them. The URL is
  // the source of truth — sync the view state from the path so a refresh or a
  // shared link lands on the right place (no more lost state).
  const pathname = usePathname();
  const router = useRouter();
  // Public routed views whose content is server-rendered and passed in via
  // `mainSlot`. NoteWrapper renders the slot for these (no notes sidebar).
  const publicRouted =
    pathname === "/roadmap" ||
    pathname === "/pricing" ||
    pathname === "/the-how" ||
    pathname === "/the-what" ||
    pathname === "/tools" ||
    pathname.startsWith("/tools/");
  useEffect(() => {
    const isSettings = pathname === "/settings";
    const isAdmin = pathname === "/admin";
    const isNotebooks = pathname === "/notebooks";
    const nbViewMatch = pathname.match(/^\/notebooks\/([^/]+)$/);
    const nbViewId = nbViewMatch ? decodeURIComponent(nbViewMatch[1]) : null;
    const sharedMatch = pathname.match(/^\/n\/([^/]+)$/);
    setShowSettings(isSettings);
    setShowAdmin(isAdmin);
    // Notebooks grid (Level 1) and notebook view (Level 2) are URL-driven and
    // never co-render — exactly one is set from the path.
    setShowNotebooksGrid(isNotebooks);
    setNotebookViewId(nbViewId);
    setSettingsSection(
      isSettings
        ? new URLSearchParams(window.location.search).get("section") ?? undefined
        : undefined,
    );
    // Any routed/notebook/shared navigation leaves the notifications view.
    if (pathname !== "/") setShowNotifications(false);
    if (isSettings || isAdmin || publicRouted) {
      setShowTrash(false);
      setSharedShortcode(null);
      setSidebarOpen(false);
      setShowAccountDrawer(false);
    } else if (isNotebooks || nbViewId) {
      // Notebooks keep the sidebar OPEN — it shows the notebook tree (spec §3)
      // alongside the grid (Level 1) or notebook view (Level 2) in the main area.
      setShowTrash(false);
      setSharedShortcode(null);
      setShowAccountDrawer(false);
      setSidebarOpen(true);
    } else if (sharedMatch) {
      // A public shared-note link (/n/<shortcode>) — open it in the shell (rail
      // + sidebar + the note in the main area), not the old standalone page.
      setShowTrash(false);
      setShowAccountDrawer(false);
      const sc = decodeURIComponent(sharedMatch[1]);
      const reveal = revealSharedRef.current?.shortcode === sc ? revealSharedRef.current : null;
      revealSharedRef.current = null;
      setSharedShortcode(sc);
      if (reveal) {
        window.dispatchEvent(new Event("justnoted:show-shared"));
        setMobileTab("shared");
      }
      setSidebarOpen(!reveal?.narrow);
    } else {
      setSidebarOpen(true);
    }
    // Tab-bar highlight (spec §2.3). Signed-in users reach Tools via the You
    // tab, so You is active on /tools/*. Other public routes aren't in the tab
    // bar, so nothing highlights ("none").
    const isTools = pathname === "/tools" || pathname.startsWith("/tools/");
    if (isSettings) setMobileTab("settings");
    else if (isNotebooks || nbViewId) setMobileTab("notebooks");
    else if (isTools) setMobileTab("you");
    else if (publicRouted) setMobileTab("none");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Apply the saved editor font + size once on load.
  useEffect(() => {
    applyEditorFont(readEditorFont());
    applyEditorFontSize(readEditorFontSize());
  }, []);

  // Remember whether the main area last showed a shared note, and restore it on
  // reload or after switching back to this account. The own-note half lives in
  // ActiveNoteEditor; both are per account (utils/account-place), so another
  // account's shared note is never reopened here (it showed "Can't access
  // note"). Only restored on "/": any other path (a /n/ link, Settings) decides
  // the view itself.
  const [placeAccount, setPlaceAccount] = useState<string | null>(null);
  // The shortcode opened by this restore (not by the user). If it can't be
  // opened any more, it closes quietly to the Notes panel instead of an error.
  const restoredSharedRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const pathAtLoad = window.location.pathname;
    currentAccount().then(async (account) => {
      // "Start fresh" (Settings › Appearance): nothing reopens on load.
      const onOpen = await bootOnOpen(account);
      if (cancelled) return;
      const sc = onOpen === "fresh" ? null : sharedToRestore(readPlace(account), pathAtLoad);
      // Never over a note opened while the session was read.
      if (sc && window.location.pathname === "/") {
        restoredSharedRef.current = sc;
        setSharedShortcode((cur) => cur ?? sc);
      }
      setPlaceAccount(account);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!placeAccount) return; // don't clobber before the restore runs
    writePlace(placeAccount, { shared: sharedShortcode });
  }, [sharedShortcode, placeAccount]);
  // Close any shared-note split when the shared note itself closes.
  useEffect(() => {
    if (!sharedShortcode) setSharedSplitNoteId(null);
  }, [sharedShortcode]);

  // Record the current account (fresh tokens) into the device store so it's
  // listed in the account switcher and switchable later. Re-capture on token
  // refresh so the active account's stored session never goes stale (Supabase
  // rotates refresh tokens).
  useEffect(() => {
    const supabase = createClient();
    captureCurrentAccount(supabase).catch(() => {});
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        captureCurrentAccount(supabase).catch(() => {});
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  // Cross-component triggers from the rail.
  useEffect(() => {
    const openGrid = () => router.push("/notebooks");
    // Settings replaces the notes sidebar (its own section list stands in for it).
    // An optional string detail deep-links to a section (e.g. "Plan & usage").
    // These now navigate — NoteWrapper's URL effect drives the view. Dispatchers
    // (rail buttons, upgrade upsells) are unchanged; they just route now.
    // Routed views toggle: tapping the rail/nav button for the view you're
    // already on navigates back to the notes app ("/"). A deep-linked Settings
    // section (detail string, e.g. from an upgrade upsell) always opens, never
    // toggles off. window.location.pathname is read at call time so these
    // once-registered handlers don't capture a stale path.
    const openSettings = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail === "string" && detail) {
        router.push(`/settings?section=${encodeURIComponent(detail)}`);
        return;
      }
      router.push(window.location.pathname === "/settings" ? "/" : "/settings");
    };
    const openSearch = () => setShowSearch(true);
    // Help opens the in-app Help modal (listens for the same event, which toggles).
    const openHelp = () => {};
    const openRoadmap = () =>
      router.push(window.location.pathname === "/roadmap" ? "/" : "/roadmap");
    const openTools = () =>
      router.push(window.location.pathname.startsWith("/tools") ? "/" : "/tools");
    const openAdmin = () =>
      router.push(window.location.pathname === "/admin" ? "/" : "/admin");
    window.addEventListener("justnoted:open-notebooks-grid", openGrid);
    window.addEventListener("justnoted:open-settings", openSettings);
    window.addEventListener("justnoted:open-search", openSearch);
    window.addEventListener("justnoted:open-help", openHelp);
    window.addEventListener("justnoted:open-roadmap", openRoadmap);
    window.addEventListener("justnoted:open-tools", openTools);
    window.addEventListener("justnoted:open-admin", openAdmin);
    return () => {
      window.removeEventListener("justnoted:open-notebooks-grid", openGrid);
      window.removeEventListener("justnoted:open-settings", openSettings);
      window.removeEventListener("justnoted:open-search", openSearch);
      window.removeEventListener("justnoted:open-help", openHelp);
      window.removeEventListener("justnoted:open-roadmap", openRoadmap);
      window.removeEventListener("justnoted:open-tools", openTools);
      window.removeEventListener("justnoted:open-admin", openAdmin);
    };
  }, []);

  // Rail "Notifications" — open the notifications main-area view (toggle off if
  // already showing). Opening leaves any other full-screen view and returns to
  // "/", but never collapses the rail; the sidebar list is hidden by passing
  // notificationsActive to <Sidebar/> (not by closing a note).
  const toggleNotifications = useCallback(() => {
    setShowNotifications((prev) => {
      if (prev) return false;
      setShowTrash(false);
      setShowAccountDrawer(false);
      setShowNotebooksGrid(false);
      setNotebookViewId(null);
      setSharedShortcode(null);
      if (window.location.pathname !== "/") router.push("/");
      return true;
    });
  }, [router]);

  const handleForceSave = useCallback(() => {
    noteFlushFunctions.current.forEach((flushFn) => {
      try { flushFn(); } catch {}
    });
  }, [noteFlushFunctions]);

  // Close any full-screen view (Settings, notebooks grid/view, Trash, an open
  // shared note, a routed public view) and return to the notes app. Fired by the
  // rail's Notes/Shared/Notifications items so they always switch the view (B6).
  // Idempotent: the state clears are no-ops when nothing is open, and we only
  // navigate when not already on "/".
  const exitFullscreen = useCallback(() => {
    setShowAccountDrawer(false);
    setShowTrash(false);
    setShowNotifications(false);
    setShowNotebooksGrid(false);
    setNotebookViewId(null);
    // Deliberately do NOT clear sharedShortcode here: using the rail to switch
    // which list the sidebar shows must not close the note you're reading. Only
    // an explicit note click (onNoteClick/onOpenShared), Escape, or the shared
    // view's own Close changes the open document.
    useNotesStore.getState().setActiveNotebookId(null);
    if (window.location.pathname !== "/") router.push("/");
  }, [router]);
  useEffect(() => {
    const onExit = () => exitFullscreen();
    window.addEventListener("justnoted:exit-fullscreen", onExit);
    return () => window.removeEventListener("justnoted:exit-fullscreen", onExit);
  }, [exitFullscreen]);

  // ===== Mobile bottom-tab navigation (design surface 08) =====
  const goNotes = useCallback(() => {
    // Toggle: tapping Notes while its list is already open collapses the sidebar
    // to reveal the note behind it.
    if (mobileTab === "notes" && useNotesStore.getState().sidebarOpen) {
      setSidebarOpen(false);
      return;
    }
    router.push("/");
    setShowAccountDrawer(false);
    setShowTrash(false);
    setShowNotifications(false);
    setShowNotebooksGrid(false);
    setSharedShortcode(null);
    useNotesStore.getState().setActiveNotebookId(null);
    window.dispatchEvent(new Event("justnoted:show-notes"));
    setSidebarOpen(true);
    setMobileTab("notes");
  }, [setSidebarOpen, router, mobileTab]);

  const goNotebooks = useCallback(() => {
    // Toggle: tapping Notebooks while already in the notebooks area returns to
    // notes; otherwise open the grid (Level 1).
    if (window.location.pathname.startsWith("/notebooks")) {
      router.push("/");
      setMobileTab("notes");
      return;
    }
    setShowAccountDrawer(false);
    router.push("/notebooks");
    setMobileTab("notebooks");
  }, [router]);

  // A notification about a shared note: switch the rail and sidebar to Shared,
  // open the note and let the Shared list highlight it (it matches on the
  // shortcode). On a phone the note is shown, not the full-width list over it.
  //
  // Navigate first and change nothing else until the route lands: a server
  // action started before router.push (the note fetch, the Shared list load)
  // is aborted by the navigation and never resolves, leaving "Loading…".
  const openSharedFromNotification = useCallback((shortcode: string) => {
    const target = `/n/${encodeURIComponent(shortcode)}`;
    revealSharedRef.current = { shortcode, narrow: window.innerWidth < 768 };
    if (window.location.pathname === target) {
      // Already on the link (the note was open before Notifications): the
      // route sync won't run, so apply it here.
      revealSharedRef.current = null;
      setShowNotifications(false);
      setSharedShortcode(shortcode);
      window.dispatchEvent(new Event("justnoted:show-shared"));
      setMobileTab("shared");
      setSidebarOpen(window.innerWidth >= 768);
      return;
    }
    router.push(target);
  }, [router, setSidebarOpen]);

  const goShared = useCallback(() => {
    // Toggle: tapping Shared while its list is already open collapses the sidebar.
    if (mobileTab === "shared" && useNotesStore.getState().sidebarOpen) {
      setSidebarOpen(false);
      return;
    }
    router.push("/");
    setShowAccountDrawer(false);
    setShowTrash(false);
    setShowNotifications(false);
    setShowNotebooksGrid(false);
    setSharedShortcode(null);
    window.dispatchEvent(new Event("justnoted:show-shared"));
    setSidebarOpen(true);
    setMobileTab("shared");
  }, [setSidebarOpen, router, mobileTab]);

  // "You": logged in → account drawer (switch / add / log out / help);
  // logged out → sign in. It no longer jumps to Settings.
  const goYou = useCallback(() => {
    if (isAuthenticated) {
      setShowAccountDrawer(true);
    } else {
      router.push("/get-access");
    }
    setMobileTab("you");
  }, [isAuthenticated, router]);

  const goSettings = useCallback(() => {
    // Toggle: tapping Settings while already on it returns to notes.
    if (pathname === "/settings") {
      router.push("/");
      setMobileTab("notes");
      return;
    }
    router.push("/settings");
    setShowTrash(false);
    setShowNotebooksGrid(false);
    setSharedShortcode(null);
    setMobileTab("settings");
  }, [router, pathname]);

  const mobileNewNote = useCallback(() => {
    notesOperations.addNote();
    setShowNotifications(false);
    setSidebarOpen(false);
    setMobileTab("notes");
  }, [notesOperations, setSidebarOpen]);

  // Phase 0 — flush pending edits when the tab is hidden or closed.
  // visibilitychange→hidden is the signal browsers reliably deliver before a
  // tab is discarded (and while the page is still alive, so async saves can
  // complete); pagehide is the backup for bfcache/navigation. beforeunload
  // alone is not dependable for saving.
  //
  // "justnoted:leaving" goes out first (synchronously) so the open editor makes
  // its unsaved text durable before the async save starts — the IDB copy plus an
  // offline-queue entry, and on close a keepalive save for cloud notes. A tab
  // that dies mid-save then still has the edit queued for the next load.
  useEffect(() => {
    const announceLeaving = (closing: boolean) => {
      try {
        window.dispatchEvent(new CustomEvent("justnoted:leaving", { detail: { closing } }));
      } catch {}
    };
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") return;
      announceLeaving(false);
      handleForceSave();
    };
    const onPageHide = () => {
      announceLeaving(true);
      handleForceSave();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    // Explicit flush request (e.g. just before logout, while still authenticated).
    window.addEventListener("justnoted:flush", handleForceSave);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("justnoted:flush", handleForceSave);
    };
  }, [handleForceSave]);


  const handleSaveNotebook = useCallback(async (data: {
    name: string;
    coverType: CoverType;
    coverValue: string;
    pendingFile?: File | null;
  }) => {
    if (!activeNotebook) return;

    let finalCoverType = data.coverType;
    let finalCoverValue = data.coverValue;

    if (data.pendingFile) {
      const uploadedUrl = await uploadNotebookCover(activeNotebook.id, data.pendingFile);
      if (uploadedUrl) {
        finalCoverType = "custom";
        finalCoverValue = uploadedUrl;
      } else {
        throw new Error("Failed to upload cover image.");
      }
    }

    const result = await updateNotebook(activeNotebook.id, {
      name: data.name,
      coverType: finalCoverType,
      coverValue: finalCoverValue,
    });

    if (result.success && result.notebook) {
      updateNotebookInStore(activeNotebook.id, result.notebook);
    } else {
      throw new Error(result.error || "Failed to update notebook");
    }
  }, [activeNotebook, updateNotebookInStore]);

  const handleDeleteNotebook = useCallback(async () => {
    if (!activeNotebook) return;
    const result = await deleteNotebook(activeNotebook.id);
    if (result.success) {
      removeNotebook(activeNotebook.id);
      recalculateNotebookCounts();
    } else {
      throw new Error(result.error || "Failed to delete notebook");
    }
  }, [activeNotebook, removeNotebook, recalculateNotebookCounts]);

  // Creating a note must also BRING YOU TO IT. Done naively (just addNote), a
  // Ctrl+J / "New note" fired while a read-only shared note is open creates the
  // note behind the still-visible shared view, and the sidebar may still be on
  // the Shared list — so the new note is nowhere in sight. Leave the shared view
  // (and its /n/ URL), force the sidebar back to the Notes list, then create.
  const handleNewNote = useCallback(() => {
    if (sharedShortcode) {
      setSharedShortcode(null);
      if (window.location.pathname.startsWith("/n/")) router.replace("/");
    }
    setShowNotifications(false);
    window.dispatchEvent(new Event("justnoted:show-notes"));
    notesOperations.addNote();
  }, [sharedShortcode, router, notesOperations]);

  // Keyboard shortcuts
  useKeyboardShortcuts({
    onNewNote: handleNewNote,
    onSave: handleForceSave,
    onToggleSplitView: undefined,
    onSearch: () => setShowSearch(true),
    // Escape closes the top open main-area layer first; the hook then handles
    // the sidebar on the next press. Order = visual stacking, most-recent first.
    onEscape: () => {
      if (pathname.startsWith("/tools/")) { router.push("/tools"); return true; } // a tool → tools grid
      if (publicRouted || showAdmin || showSettings) { router.push("/"); return true; }
      if (notebookViewId) { router.push("/notebooks"); return true; } // Level 2 → Level 1
      if (showNotebooksGrid) { router.push("/"); return true; }       // Level 1 → notes
      if (showNotifications) { setShowNotifications(false); return true; }
      if (showTrash) { setShowTrash(false); setSidebarOpen(true); return true; }
      if (sharedShortcode) { setSharedShortcode(null); setSidebarOpen(true); return true; }
      return false;
    },
  });

  return (
    <NotesErrorBoundary>
      {switchMarker && !hasServerSynced && <AccountSwitchTransition target={switchMarker} />}
      <AccountDeletionGate />
      <SkipLinks notes={!publicRouted} />

      {/* Shell: on desktop the rail owns navigation; on mobile a bottom tab bar
          (design surface 08) sits below the rail+sidebar+editor row. */}
      <div className="flex flex-col h-dvh overflow-hidden">
      <div className="flex flex-1 min-h-0">
        {/* Sidebar (its own icon rail owns primary navigation) */}
        <Sidebar
          onNoteClick={() => { setSharedShortcode(null); setShowNotifications(false); }}
          notificationsActive={showNotifications}
          notifUnread={notif.unread}
          onOpenNotifications={toggleNotifications}
          onBulkDelete={(noteIds) => {
            noteIds.forEach((id) => notesOperations.deleteNote(id));
          }}
          onDeleteNote={(noteId) => notesOperations.deleteNote(noteId)}
          onMoveNote={(noteId, notebookId) => {
            const { optimisticUpdateNote, recalculateNotebookCounts } = useNotesStore.getState();
            optimisticUpdateNote(noteId, { notebookId });
            recalculateNotebookCounts();
            import("@/app/actions/notebookActions").then(({ bulkAssignNotesToNotebook }) => {
              bulkAssignNotesToNotebook([noteId], notebookId);
            });
          }}
          onOpenTrash={() => {
            setShowTrash(true);
            // Phone: the list fills the screen, so Trash (in the main area) would
            // open off-screen. Hide the list, as opening a shared note does.
            if (typeof window !== "undefined" && window.innerWidth < 768) setSidebarOpen(false);
          }}
          onNewNote={handleNewNote}
          onTogglePin={(noteId, isPinned) => notesOperations.updatePinStatus(noteId, isPinned)}
          onTransferNote={(noteId, targetSource) => notesOperations.transferNote(noteId, targetSource)}
          onReorderNote={(draggedId, targetId) => notesOperations.reorderByDrag(draggedId, targetId)}
          onOpenShared={(shortcode) => {
            setSharedShortcode(shortcode);
            if (typeof window !== "undefined" && window.innerWidth < 768) {
              setSidebarOpen(false);
            }
          }}
          activeShortcode={sharedShortcode}
        />

        {/* Main area: the editor, or a read-only shared note when one is open. */}
        <main
          id="main-content"
          className="flex-1 flex flex-col min-w-0 bg-[var(--color-canvas)]"
          role="main"
          aria-label={sharedShortcode ? "Shared note" : "Note editor"}
        >
          {publicRouted ? (
            // Server-rendered public view (Pricing / Roadmap / the-how / the-what
            // / Tools) passed in from the marker page — content is in the first
            // HTML response for SEO.
            mainSlot
          ) : showAdmin ? (
            <AdminView onClose={() => router.push("/")} />
          ) : showSettings ? (
            <SettingsView
              initialSection={settingsSection}
              onClose={() => router.push("/")}
            />
          ) : showTrash ? (
            <TrashView onClose={() => { setShowTrash(false); setSidebarOpen(true); }} />
          ) : showNotifications ? (
            <NotificationsView
              items={notif.items}
              unread={notif.unread}
              onRead={(id) => notif.markRead(id)}
              onMarkAll={() => notif.markAll()}
              onClearAll={() => notif.clearAll()}
              onClose={() => setShowNotifications(false)}
              onOpenShared={openSharedFromNotification}
            />
          ) : notebookViewId ? (
            <NotebookView
              notebookId={notebookViewId}
              onNavigateNotebook={(id) => router.push(id ? `/notebooks/${id}` : "/notebooks")}
              onOpenNotes={(id) => {
                const s = useNotesStore.getState();
                s.setActiveNotebookId(id);
                window.dispatchEvent(new Event("justnoted:show-notes"));
                router.push("/");
              }}
              onEdit={(id) =>
                window.dispatchEvent(new CustomEvent("justnoted:edit-notebook", { detail: id }))
              }
            />
          ) : showNotebooksGrid ? (
            <NotebooksGrid
              onClose={() => router.push("/")}
              onOpenNotebookView={(id) => router.push(`/notebooks/${id}`)}
              onNewNotebook={() =>
                window.dispatchEvent(new Event("justnoted:new-notebook"))
              }
              onDropNote={(noteId, notebookId) => {
                const s = useNotesStore.getState();
                s.optimisticUpdateNote(noteId, { notebookId });
                s.recalculateNotebookCounts();
                import("@/app/actions/notebookActions").then(({ bulkAssignNotesToNotebook }) => {
                  bulkAssignNotesToNotebook([noteId], notebookId);
                });
              }}
            />
          ) : sharedShortcode ? (
            <div className="flex-1 flex h-full overflow-hidden">
              <div
                className={`flex-1 min-w-0 flex flex-col ${
                  sharedSplitNoteId ? "md:border-r md:border-[var(--color-hairline)]" : ""
                }`}
              >
                <SharedNoteInline
                  shortcode={sharedShortcode}
                  onClose={() => {
                    setSharedShortcode(null);
                    if (pathname.startsWith("/n/")) router.replace("/");
                  }}
                  onUnavailable={
                    restoredSharedRef.current === sharedShortcode
                      ? () => {
                          restoredSharedRef.current = null;
                          setSharedShortcode(null);
                          window.dispatchEvent(new Event("justnoted:show-notes"));
                        }
                      : undefined
                  }
                  onToggleSplit={() => setSharedSplitNoteId((v) => (v ? null : "pick"))}
                />
              </div>
              {sharedSplitNoteId && (
                <div className="hidden md:flex flex-1 min-w-0 flex-col overflow-y-auto bg-[var(--color-canvas)]">
                  {(() => {
                    const splitNote = notes.find((n) => n.id === sharedSplitNoteId) || null;
                    return splitNote ? (
                      <NoteEditor
                        key={splitNote.id}
                        note={splitNote}
                        userId={userId || ""}
                        isAuthenticated={isAuthenticated}
                        notesOperations={notesOperations}
                        registerNoteFlush={registerNoteFlush}
                        unregisterNoteFlush={unregisterNoteFlush}
                        onToggleSplit={() => setSharedSplitNoteId(null)}
                        onChangeSplitNote={() => setSharedSplitNoteId("pick")}
                      />
                    ) : (
                      <NotePicker
                        currentNoteId=""
                        onPick={(id) => setSharedSplitNoteId(id)}
                        onClose={() => setSharedSplitNoteId(null)}
                      />
                    );
                  })()}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Mobile editor nav (design surface 08) — desktop uses its own toolbar. */}
              <MobileEditorNav
                onBack={() => { setSidebarOpen(true); setMobileTab("notes"); }}
                onShare={() => window.dispatchEvent(new Event("justnoted:open-share"))}
                onMore={() => window.dispatchEvent(new Event("justnoted:open-note-actions"))}
              />
              <ActiveNoteEditor
                userId={userId || ""}
                isAuthenticated={isAuthenticated}
                notesOperations={notesOperations}
                registerNoteFlush={registerNoteFlush}
                unregisterNoteFlush={unregisterNoteFlush}
              />
            </>
          )}
        </main>
      </div>

        {/* Mobile bottom tab bar (design surface 08). */}
        <MobileTabBar
          active={mobileTab}
          onNotes={goNotes}
          onNotebooks={goNotebooks}
          onShared={goShared}
          onSettings={goSettings}
          onYou={goYou}
        />
      </div>

      <MobileAccountDrawer open={showAccountDrawer} onClose={() => setShowAccountDrawer(false)} />
      <SignedOutNotice />

      {/* Mobile FAB — new note, shown on the notes list only (not the Shared
          list, where a new note makes no sense and it covers the rows). */}
      {sidebarOpen && mobileTab !== "shared" && !publicRouted && !showAdmin && !showSettings && !showTrash && !showNotifications && !showNotebooksGrid && !notebookViewId && !sharedShortcode && (
        <MobileFab onClick={mobileNewNote} />
      )}

      {/* Split view */}

      <UndoDeleteToast onUndo={notesOperations.restoreNote} onDiscard={notesOperations.discardFailedRestore} />
      <OfflineIndicator />
      <HelpModal />
      <SearchModal open={showSearch} onClose={() => setShowSearch(false)} />

      <NotebookModal
        isOpen={showNotebookModal}
        onClose={() => setShowNotebookModal(false)}
        notebook={activeNotebook}
        onSave={handleSaveNotebook}
        onDelete={handleDeleteNotebook}
      />
    </NotesErrorBoundary>
  );
}
