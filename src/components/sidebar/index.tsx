"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { currentAccount, readPlace, writePlace, type RailView } from "@/utils/account-place";
import { Shortcut } from "@/components/ui/shortcut";
import { useShortcut } from "@/utils/shortcut-label";
import { useEscapeLayer, useDismissableLayer } from "@/utils/escape-stack";
import { useMediaQuery, OVERLAY_VIEWPORT } from "@/hooks/use-media-query";
import { usePathname } from "next/navigation";
import { useNotesStore } from "@/stores/notes-store";
import { useShallow } from "zustand/react/shallow";
import { amIAdmin } from "@/app/actions/adminActions";
import { Notebook, CoverType } from "@/types/notebook";
import {
  createNotebook,
  updateNotebook,
  deleteNotebook,
  getNotebookNoteCounts,
} from "@/app/actions/notebookActions";
import { fetchSidebar } from "@/lib/sidebar-client";
import { uploadNotebookCover } from "@/utils/storage/cover-upload";
import NotebookNavList from "@/components/notebook-nav-list";
import SharedNavList from "@/components/shared-nav-list";
import NoteCard from "@/components/notes/note-card";
import TagPicker from "@/components/tag-picker";
import { DEFAULT_SORT, PINNED_OPTIONS, SORT_OPTIONS, SOURCE_OPTIONS } from "@justnoted/core/list-options";
import NotebookModal from "@/components/notebook-modal";
import TagFilter, { useNotesViewTagChoices } from "@/components/tag-filter";
import { bulkGetNoteTags } from "@/app/actions/tagActions";
import BulkActionBar from "@/components/bulk-action-bar";
import NotebookMoveMenu from "@/components/notebook-move-menu";
import AccountMenu from "@/components/account-menu";
import NotebookTree from "@/components/sidebar/notebook-tree";
import ToolboxIcon from "@/components/tools/toolbox-icon";
import { SwipeableRow } from "@/components/mobile-chrome";
import {
  IconX,
  IconSearch,
  IconPin,
  IconPinFilled,
  IconCloud,
  IconFilterOff,
  IconLayoutGrid,
  IconCheckbox,
  IconSquare,
  IconSquareCheck,
  IconDeviceDesktop,

  IconTrash,
  IconNotebook,
  IconGripVertical,
  IconPlus,
  IconChevronDown,
  IconAdjustmentsHorizontal,
  IconDoorEnter,
  IconHelp,
  IconLayoutKanban,
  IconShieldCog,
  IconNote,

  IconShare,
  IconBell,
} from "@tabler/icons-react";
import { Dropdown, DropdownItem } from "@/components/ds/dropdown";
import { ConfirmModal, Modal } from "@/components/ds/modal";
import { FullPageLink } from "@/components/ui/full-page-link";

interface SidebarProps {
  onNoteClick?: (noteId: string) => void;
  onBulkDelete?: (noteIds: string[]) => void;
  onDeleteNote?: (noteId: string) => void;
  onMoveNote?: (noteId: string, notebookId: string | null) => void;
  onOpenTrash?: () => void;
  onNewNote?: () => void;
  onOpenShared?: (shortcode: string) => void;
  onTogglePin?: (noteId: string, isPinned: boolean) => void;
  onTransferNote?: (noteId: string, targetSource: "redis" | "supabase") => void;
  /** Manual sort: drag `draggedId` onto `targetId` (see NotesOperations.reorderByDrag). */
  onReorderNote?: (draggedId: string, targetId: string) => void;
  /** Shortcode of the shared note currently open, for the active highlight. */
  activeShortcode?: string | null;
  /** True when the notifications main-area view is open (hides the list). */
  notificationsActive?: boolean;
  /** Unread count for the rail's Notifications badge. */
  notifUnread?: number;
  /** Open/toggle the notifications main-area view (owned by NoteWrapper). */
  onOpenNotifications?: () => void;
}

export default function Sidebar({ onNoteClick, onBulkDelete, onDeleteNote, onMoveNote, onOpenTrash, onNewNote, onOpenShared, onTogglePin, onTransferNote, onReorderNote, activeShortcode, notificationsActive, notifUnread = 0, onOpenNotifications }: SidebarProps) {
  const { sc: shortcutLabel } = useShortcut();
  // Id-scoped / shallow selector (B8/D13): subscribe to exactly the slices this
  // component reads, compared shallowly, so a store write the sidebar doesn't
  // care about (presence, chat unread, another note's content persist that only
  // mutates `notes`) no longer repaints the whole list. The list rows are
  // additionally memoised (see NoteCard), so even when `notes` does change only
  // the row whose data changed repaints.
  const {
    sidebarOpen,
    setSidebarOpen,
    searchQuery,
    setSearchQuery,
    filterSource,
    setFilterSource,
    filterPinned,
    setFilterPinned,
    clearFilters,
    sortBy,
    setSortBy,
    activeNoteId,
    setActiveNoteId,
    getFilteredNotes,
    notes,
    isSaving,
    isAuthenticated,
    notebooks,
    setNotebooks,
    activeNotebookId,
    setActiveNotebookId,
    notebooksLoading,
    setNotebooksLoading,
    addNotebook,
    updateNotebookInStore,
    removeNotebook,
    updateNotebookCounts,
    recalculateNotebookCounts,
    tags,
    noteTagMap,
    setTags,
    setNoteTagMap,
    setTagsLoading,
    filterTagIds,
  } = useNotesStore(
    useShallow((s) => ({
      sidebarOpen: s.sidebarOpen,
      setSidebarOpen: s.setSidebarOpen,
      searchQuery: s.searchQuery,
      setSearchQuery: s.setSearchQuery,
      filterSource: s.filterSource,
      setFilterSource: s.setFilterSource,
      filterPinned: s.filterPinned,
      setFilterPinned: s.setFilterPinned,
      clearFilters: s.clearFilters,
      sortBy: s.sortBy,
      setSortBy: s.setSortBy,
      activeNoteId: s.activeNoteId,
      setActiveNoteId: s.setActiveNoteId,
      getFilteredNotes: s.getFilteredNotes,
      notes: s.notes,
      isSaving: s.isSaving,
      isAuthenticated: s.isAuthenticated,
      notebooks: s.notebooks,
      setNotebooks: s.setNotebooks,
      activeNotebookId: s.activeNotebookId,
      setActiveNotebookId: s.setActiveNotebookId,
      notebooksLoading: s.notebooksLoading,
      setNotebooksLoading: s.setNotebooksLoading,
      addNotebook: s.addNotebook,
      updateNotebookInStore: s.updateNotebook,
      removeNotebook: s.removeNotebook,
      updateNotebookCounts: s.updateNotebookCounts,
      recalculateNotebookCounts: s.recalculateNotebookCounts,
      tags: s.tags,
      noteTagMap: s.noteTagMap,
      setTags: s.setTags,
      setNoteTagMap: s.setNoteTagMap,
      setTagsLoading: s.setTagsLoading,
      filterTagIds: s.filterTagIds,
    })),
  );

  const sidebarRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Modal state
  const [isNotebookModalOpen, setIsNotebookModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<Notebook | null>(null);
  // Drag and drop for note reordering
  const [draggedNoteId, setDraggedNoteId] = useState<string | null>(null);
  const [dragOverNoteId, setDragOverNoteId] = useState<string | null>(null);

  // Multi-select state
  // Storage info: tapping a note's status dot or Local/Cloud badge opens a modal
  // explaining what they mean, with the option to move the note's storage.
  const [storageInfoNoteId, setStorageInfoNoteId] = useState<string | null>(null);

  const [selectMode, setSelectMode] = useState(false);
  // Mirror selectMode into a ref so the per-row open handler reads the CURRENT
  // mode even when its memoised NoteCard was not re-rendered on the toggle.
  const selectModeRef = useRef(selectMode);
  selectModeRef.current = selectMode;
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());

  // Delete confirmation
  const [deleteNoteId, setDeleteNoteId] = useState<string | null>(null);
  // Mobile: note being moved via swipe-right → shows a notebook picker sheet.
  const [moveNoteId, setMoveNoteId] = useState<string | null>(null);

  // Rail navigation: which panel the content column shows. Defaults to "notes";
  // the last-open view is restored from localStorage on mount (see effects below).
  // Notifications is NOT a rail view — it opens as a main-area view (owned by
  // NoteWrapper), so selecting it never shows a sidebar list.
  const [railView, setRailView] = useState<RailView>("notes");
  // Current route — drives active state on the routed rail entries (Admin /
  // Roadmap / Settings each own a URL).
  const pathname = usePathname();
  // On a routed full-screen view (Settings / Admin / Roadmap) the notes list
  // must never show — the sidebar collapses to just the rail, regardless of the
  // sidebarOpen flag (whose default is true and can win a race on those routes,
  // leaving the list docked over the rail).
  // Notebooks routes keep the sidebar open and show the notebook TREE instead of
  // the notes list (spec §2/§3) — so they are NOT routed-full-screen views.
  const onNotebooksRoute = pathname === "/notebooks" || pathname.startsWith("/notebooks/");
  const isRoutedView =
    pathname === "/settings" ||
    pathname === "/admin" ||
    pathname === "/roadmap" ||
    pathname === "/pricing" ||
    pathname === "/the-how" ||
    pathname === "/the-what" ||
    pathname === "/tools" ||
    pathname.startsWith("/tools/");
  // True only on the notes app itself (not a routed view or a notebook route) —
  // so the Notes/Shared rail items don't show active alongside a routed view's
  // own active item.
  const onNotesApp = !isRoutedView && !onNotebooksRoute;
  // Notifications opens in the main area with no sidebar list, so force the
  // aside down to just the rail while it's active (independent of sidebarOpen,
  // which stays as-is so the list returns when notifications closes).
  const listOpen = sidebarOpen && !isRoutedView && !notificationsActive;
  // Filters live in a slide-up sheet, out of the list's way
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  // Show the Admin rail entry only to admins (role >= 10). Server enforces the
  // real gate; this just hides the button.
  const [isAdmin, setIsAdmin] = useState(false);
  // Re-check on auth changes (not just mount) so signing in on a persistent
  // shell / another tab reveals the Admin entry without a manual refresh. Guests
  // are never admin, so clear it immediately when logged out.
  useEffect(() => {
    if (!isAuthenticated) { setIsAdmin(false); return; }
    amIAdmin().then(setIsAdmin).catch(() => {});
  }, [isAuthenticated]);

  // Restore this account's last-open rail view once the account is known (in an
  // effect, not the useState initialiser, to avoid a hydration mismatch: the
  // server always renders "notes"). Per account (utils/account-place), so a
  // switch never carries the previous account's panel across. After a switch,
  // a remembered note that's gone sends the panel back to Notes via
  // justnoted:show-notes (ActiveNoteEditor / NoteWrapper).
  const [railAccount, setRailAccount] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    currentAccount().then((account) => {
      if (!alive) return;
      const panel = readPlace(account).panel;
      if (panel) setRailView(panel);
      setRailAccount(account);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Persist the rail view whenever it changes (only after the restore above).
  useEffect(() => {
    if (railAccount) writePlace(railAccount, { panel: railView });
  }, [railView, railAccount]);

  // Opening a notebook from the grid switches the sidebar back to the notes list.
  useEffect(() => {
    const showNotes = () => setRailView("notes");
    const showShared = () => setRailView("shared");
    window.addEventListener("justnoted:show-notes", showNotes);
    window.addEventListener("justnoted:show-shared", showShared);
    return () => {
      window.removeEventListener("justnoted:show-notes", showNotes);
      window.removeEventListener("justnoted:show-shared", showShared);
    };
  }, []);

  const filteredNotes = getFilteredNotes();
  const tagChoiceCount = useNotesViewTagChoices().length;
  // Drag to reorder only where the order shown IS the manual order.
  const canReorder = sortBy === DEFAULT_SORT && !selectMode && !!onReorderNote;
  const hasActiveFilters = searchQuery || filterSource !== "all" || filterPinned !== "all" || activeNotebookId !== null || filterTagIds.length > 0;
  // Label for the notes-view header (current notebook context)
  const viewContextName =
    activeNotebookId === null
      ? "All Notes"
      : activeNotebookId === "loose"
        ? "Loose Notes"
        : notebooks.find((nb) => nb.id === activeNotebookId)?.name || "Notes";

  // Ancestor chain [topmost … current] for the breadcrumb, when a real notebook
  // (not All / Loose) is selected.
  const notebookChain: Notebook[] = (() => {
    if (!activeNotebookId || activeNotebookId === "loose") return [];
    const byId = new Map(notebooks.map((nb) => [nb.id, nb]));
    const chain: Notebook[] = [];
    let id: string | null | undefined = activeNotebookId;
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      const nb = byId.get(id);
      if (!nb) break;
      chain.unshift(nb);
      id = nb.parentId;
    }
    return chain;
  })();
  const deleteNoteTitle = deleteNoteId ? filteredNotes.find(n => n.id === deleteNoteId)?.title || "this note" : "";

  const hasLoadedNotebooks = useRef(false);

  // Focus the search input only when the notes list is actually visible. Gating
  // on listOpen (not sidebarOpen) is essential on routed views: on /settings the
  // aside collapses to just the rail, but the notes list still renders clipped
  // inside a 340px inner container. sidebarOpen defaults true and briefly wins
  // before the URL effect flips it, so focusing the off-screen search input made
  // the browser horizontally scroll the aside (overflow-hidden doesn't block a
  // focus-scroll), shoving the rail off-screen and exposing the list. listOpen is
  // false the entire time on a routed view, so the focus — and the scroll — never
  // happen.
  useEffect(() => {
    if (listOpen && searchInputRef.current) {
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  }, [listOpen]);

  // Safeguard: whenever the list is collapsed, force the aside back to scrollLeft
  // 0 so nothing (a stray focus, a restored scroll position) can leave the rail
  // scrolled out of view with the clipped list showing in its place.
  useEffect(() => {
    if (!listOpen && sidebarRef.current) {
      sidebarRef.current.scrollLeft = 0;
    }
  }, [listOpen]);

  // Batched sidebar load (notebooks + tags + counts) in one round-trip via the
  // /api/sidebar route handler — off the server-action queue, one getUser().
  // Store actions are stable, so this is created once.
  const loadSidebarData = useCallback(async () => {
    setNotebooksLoading(true);
    setTagsLoading(true);
    try {
      const { notebooks, tags, counts, looseCount, sharedTagIds } = await fetchSidebar();
      setNotebooks(notebooks);
      setTags(tags);
      useNotesStore.getState().setSharedTagIds(sharedTagIds);
      updateNotebookCounts(counts, looseCount);
    } catch (error) {
      console.error("Failed to load sidebar data:", error);
    } finally {
      setNotebooksLoading(false);
      setTagsLoading(false);
    }
  }, [setNotebooksLoading, setTagsLoading, setNotebooks, setTags, updateNotebookCounts]);

  // Load notebooks and tags when authenticated (once)
  useEffect(() => {
    if (isAuthenticated && !hasLoadedNotebooks.current && !notebooksLoading) {
      hasLoadedNotebooks.current = true;
      loadSidebarData();
    }
    if (!isAuthenticated) {
      hasLoadedNotebooks.current = false;
    }
  }, [isAuthenticated, notebooksLoading, loadSidebarData]);

  // Recalculate notebook counts locally when notes array length changes
  // Using length instead of full array to avoid excessive recalculations
  const notesLength = notes.length;
  const supabaseNotesFingerprint = notes
    .filter(n => n.source === "supabase")
    .map(n => `${n.id}:${n.notebookId || ""}`)
    .join(",");

  useEffect(() => {
    if (isAuthenticated) {
      recalculateNotebookCounts();
    }
  }, [isAuthenticated, notesLength, supabaseNotesFingerprint, recalculateNotebookCounts]);

  // Load note-tag assignments when supabase notes change. Keyed on the joined
  // ids (a new array every render) and split back inside; ids are uuids.
  const supabaseNoteIdsKey = notes
    .filter((n) => n.source === "supabase")
    .map((n) => n.id)
    .join(",");

  useEffect(() => {
    if (!isAuthenticated || !supabaseNoteIdsKey) return;
    bulkGetNoteTags(supabaseNoteIdsKey.split(",")).then((result) => {
      if (result.success && result.noteTagMap) {
        setNoteTagMap(result.noteTagMap);
      }
    });
  }, [isAuthenticated, supabaseNoteIdsKey, setNoteTagMap]);

  const loadNotebookCounts = useCallback(async () => {
    try {
      const result = await getNotebookNoteCounts();
      if (result.success) {
        updateNotebookCounts(result.counts || {}, result.looseCount || 0);
      }
    } catch (error) {
      console.error("Failed to load notebook counts:", error);
    }
  }, [updateNotebookCounts]);

  // Escape closes the filter sheet (a fixed overlay). It never collapses the
  // docked sidebar; below lg the open list is a drawer over the editor, and
  // there Escape closes it like any other drawer.
  useEscapeLayer(filterSheetOpen, () => setFilterSheetOpen(false));
  const overlayViewport = useMediaQuery(OVERLAY_VIEWPORT);
  useEscapeLayer(listOpen && overlayViewport, () => setSidebarOpen(false));
  // The move-to-notebook sheet: its backdrop handles outside presses; this adds
  // Escape (it had none) and returns focus to the row that opened it.
  useDismissableLayer({ open: moveNoteId !== null, onClose: () => setMoveNoteId(null) });

  // Never leave the fixed filter sheet on screen after the sidebar closes.
  useEffect(() => {
    if (!sidebarOpen) setFilterSheetOpen(false);
  }, [sidebarOpen]);

  const handleNoteClick = useCallback(
    (noteId: string) => {
      setActiveNoteId(noteId);

      // Close sidebar first on mobile for better UX
      if (window.innerWidth < 768) {
        setSidebarOpen(false);
      }

      // Small delay to allow sidebar close animation and ensure DOM is ready
      setTimeout(() => {
        const noteElement = document.querySelector(`[data-note-id="${noteId}"]`);
        if (noteElement) {
          // Account for sticky header (64px) plus top bar (~48px)
          const headerOffset = 120;
          const elementPosition = noteElement.getBoundingClientRect().top;
          const offsetPosition = elementPosition + window.pageYOffset - headerOffset;

          window.scrollTo({
            top: offsetPosition,
            behavior: "smooth"
          });

          // Add highlight effect
          noteElement.classList.add("ring-2", "ring-[var(--color-accent-text)]", "ring-offset-2");
          setTimeout(() => {
            noteElement.classList.remove("ring-2", "ring-[var(--color-accent-text)]", "ring-offset-2");
          }, 2000);
        }
      }, 100);

      onNoteClick?.(noteId);
    },
    [setActiveNoteId, onNoteClick, setSidebarOpen]
  );

  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const [localSearchQuery, setLocalSearchQuery] = useState(searchQuery);

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      setLocalSearchQuery(value);
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
      searchDebounceRef.current = setTimeout(() => {
        setSearchQuery(value);
      }, 300);
    },
    [setSearchQuery]
  );

  // Cleanup debounce on unmount
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  const handleClearSearch = useCallback(() => {
    setLocalSearchQuery("");
    setSearchQuery("");
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    searchInputRef.current?.focus();
  }, [setSearchQuery]);

  // Multi-select handlers
  const handleToggleSelectMode = useCallback(() => {
    setSelectMode((prev) => !prev);
    if (selectMode) {
      setSelectedNoteIds(new Set());
    }
  }, [selectMode]);

  const handleToggleNoteSelection = useCallback((noteId: string) => {
    setSelectedNoteIds((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(noteId)) {
        newSet.delete(noteId);
      } else {
        newSet.add(noteId);
      }
      return newSet;
    });
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedNoteIds(new Set());
    setSelectMode(false);
  }, []);

  const handleBulkAssignComplete = useCallback(() => {
    loadNotebookCounts();
  }, [loadNotebookCounts]);

  // Notebook handlers - memoized to prevent unnecessary re-renders
  const handleNewNotebook = useCallback(() => {
    setEditingNotebook(null);
    setIsNotebookModalOpen(true);
  }, []);

  // Let the notebooks grid (main area) open the create-notebook modal.
  useEffect(() => {
    window.addEventListener("justnoted:new-notebook", handleNewNotebook);
    return () => window.removeEventListener("justnoted:new-notebook", handleNewNotebook);
  }, [handleNewNotebook]);

  const handleEditNotebook = useCallback((notebook: Notebook) => {
    setEditingNotebook(notebook);
    setIsNotebookModalOpen(true);
  }, []);

  // Let the notebooks grid's detail modal open the full edit modal (cover etc.).
  useEffect(() => {
    const onEdit = (e: Event) => {
      const id = (e as CustomEvent).detail as string;
      const nb = useNotesStore.getState().notebooks.find((n) => n.id === id);
      if (nb) handleEditNotebook(nb);
    };
    window.addEventListener("justnoted:edit-notebook", onEdit);
    return () => window.removeEventListener("justnoted:edit-notebook", onEdit);
  }, [handleEditNotebook]);

  const handleCloseNotebookModal = useCallback(() => {
    setIsNotebookModalOpen(false);
    setEditingNotebook(null);
  }, []);

  const handleDeleteNotebookFromSwitcher = useCallback(async (notebook: Notebook) => {
    // Confirm deletion
    if (!confirm(`Delete "${notebook.name}"? Notes in this notebook will become loose notes.`)) {
      return;
    }

    try {
      const result = await deleteNotebook(notebook.id);
      if (result.success) {
        removeNotebook(notebook.id);
        recalculateNotebookCounts();
      } else {
        console.error("Failed to delete notebook:", result.error);
      }
    } catch (error) {
      console.error("Failed to delete notebook:", error);
    }
  }, [removeNotebook, recalculateNotebookCounts]);

  const handleSaveNotebook = useCallback(async (data: {
    name: string;
    coverType: CoverType;
    coverValue: string;
    pendingFile?: File | null;
    wordGoal?: number;
    isHidden?: boolean;
    parentId?: string | null;
  }) => {
    if (editingNotebook) {
      // Update existing notebook
      let finalCoverType = data.coverType;
      let finalCoverValue = data.coverValue;

      // If there's a pending file, upload it first
      if (data.pendingFile) {
        const uploadedUrl = await uploadNotebookCover(editingNotebook.id, data.pendingFile);
        if (uploadedUrl) {
          finalCoverType = "custom";
          finalCoverValue = uploadedUrl;
        } else {
          throw new Error("Upload failed. Check the browser console for details.");
        }
      }

      const result = await updateNotebook(editingNotebook.id, {
        name: data.name,
        coverType: finalCoverType,
        coverValue: finalCoverValue,
        wordGoal: data.wordGoal,
        isHidden: data.isHidden,
        parentId: data.parentId !== undefined ? data.parentId : undefined,
      });

      if (result.success && result.notebook) {
        updateNotebookInStore(editingNotebook.id, result.notebook);
      } else {
        throw new Error(result.error || "Failed to update notebook");
      }
    } else {
      // Create new notebook (with default cover initially if uploading)
      const createData = {
        name: data.name,
        coverType: data.pendingFile ? "color" as CoverType : data.coverType,
        coverValue: data.pendingFile ? "#6366f1" : data.coverValue,
        parentId: data.parentId || undefined,
      };

      const result = await createNotebook(createData);
      if (result.success && result.notebook) {
        // Set hidden if toggled on during creation
        if (data.isHidden) {
          const hideResult = await updateNotebook(result.notebook.id, { isHidden: true });
          if (hideResult.success && hideResult.notebook) {
            addNotebook(hideResult.notebook);
          } else {
            addNotebook(result.notebook);
          }
        } else {
          addNotebook(result.notebook);
        }

        // If there's a pending file, upload it now
        if (data.pendingFile) {
          const uploadedUrl = await uploadNotebookCover(result.notebook.id, data.pendingFile);
          if (uploadedUrl) {
            // Update notebook with uploaded cover
            const updateResult = await updateNotebook(result.notebook.id, {
              coverType: "custom",
              coverValue: uploadedUrl,
            });

            if (updateResult.success) {
              updateNotebookInStore(result.notebook.id, {
                coverType: "custom",
                coverValue: uploadedUrl,
              });
            } else {
              console.error("Failed to update notebook with cover:", updateResult.error);
            }
          } else {
            console.error("Failed to upload cover file for new notebook");
            // Don't throw here - notebook was created, just cover failed
          }
        }
      } else {
        throw new Error(result.error || "Failed to create notebook");
      }
    }
  }, [editingNotebook, updateNotebookInStore, addNotebook]);

  const handleDeleteNotebook = useCallback(async () => {
    if (!editingNotebook) return;

    const result = await deleteNotebook(editingNotebook.id);
    if (result.success) {
      removeNotebook(editingNotebook.id);
      recalculateNotebookCounts();
    } else {
      throw new Error(result.error || "Failed to delete notebook");
    }
  }, [editingNotebook, removeNotebook, recalculateNotebookCounts]);

  return (
    <>
      {/* Overlay for mobile — tap to close */}
      <div
        className={`fixed inset-0 z-40 lg:hidden transition-opacity duration-[var(--duration-slow)] ${
          listOpen
            ? "bg-[var(--color-bg-overlay)] opacity-100"
            : "opacity-0 pointer-events-none"
        }`}
        onClick={() => setSidebarOpen(false)}
      />

      {/* Sidebar — full-width drawer on mobile (below the header); animates
          between 0 and 248px on desktop. */}
      <aside
        ref={sidebarRef}
        className={`relative left-0 h-full z-40 lg:z-auto bg-[var(--color-panel)] border-r border-[var(--color-hairline)] overflow-hidden [isolation:isolate] ${
          listOpen ? "w-full lg:w-[340px]" : "w-0 invisible lg:visible lg:w-14"
        }`}
        style={{
          flexShrink: 0,
        }}
      >
        {/* Fixed inner width so content doesn't reflow while the aside animates:
            full viewport width on mobile, 248px on desktop. */}
        <div className="flex h-full w-screen lg:w-[340px]">
          {/* Permanent icon rail — desktop primary navigation. On mobile/tablet
              this is replaced by the bottom tab bar (design surface 08). */}
          <nav className="hidden lg:flex w-14 flex-none flex-col items-center gap-1.5 py-3 border-r border-[var(--color-hairline)] bg-[var(--color-panel)]">
            {/* Logo */}
            <div
              className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-7)] text-[12px] font-bold mb-1.5"
              style={{ backgroundColor: "var(--color-accent-fill)", color: "var(--color-accent-on-fill)" }}
              aria-hidden
            >
              JN
            </div>
            {isAuthenticated && (
              <RailButton
                label="Notes"
                active={onNotesApp && railView === "notes"}
                onClick={() => {
                  // Always leave any full-screen view (Settings/grid/Trash/shared
                  // note/routed view) so Notes actually switches the view (B6).
                  window.dispatchEvent(new Event("justnoted:exit-fullscreen"));
                  if (sidebarOpen && railView === "notes" && onNotesApp) { setSidebarOpen(false); return; }
                  setActiveNotebookId(null); setRailView("notes"); setSidebarOpen(true);
                }}
              >
                <IconNote size={20} />
              </RailButton>
            )}
            {isAuthenticated && (
              <RailButton
                label="Notebooks"
                active={onNotebooksRoute}
                onClick={() => window.dispatchEvent(new Event("justnoted:open-notebooks-grid"))}
              >
                <IconNotebook size={20} />
              </RailButton>
            )}
            {isAuthenticated && (
              <RailButton
                label="Shared"
                active={onNotesApp && railView === "shared"}
                onClick={() => {
                  window.dispatchEvent(new Event("justnoted:exit-fullscreen"));
                  if (sidebarOpen && railView === "shared" && onNotesApp) { setSidebarOpen(false); return; }
                  setRailView("shared"); setSidebarOpen(true);
                }}
              >
                <IconShare size={20} />
              </RailButton>
            )}
            <RailButton
              label="Search"
              onClick={() => window.dispatchEvent(new Event("justnoted:open-search"))}
            >
              <IconSearch size={20} />
            </RailButton>
            {/* Tools — public (guests + signed-in). */}
            <RailButton
              label="Tools"
              active={pathname === "/tools" || pathname.startsWith("/tools/")}
              onClick={() => window.dispatchEvent(new Event("justnoted:open-tools"))}
            >
              <ToolboxIcon size={20} />
            </RailButton>
            <div className="flex-1" />
            {isAuthenticated && (
              <RailButton
                label="Notifications"
                active={!!notificationsActive}
                badge={notifUnread}
                onClick={() => onOpenNotifications?.()}
              >
                <IconBell size={20} />
              </RailButton>
            )}
            {isAdmin && (
              <RailButton
                label="Admin"
                active={pathname === "/admin"}
                onClick={() => window.dispatchEvent(new Event("justnoted:open-admin"))}
              >
                <IconShieldCog size={20} />
              </RailButton>
            )}
            <RailButton
              label="Roadmap"
              active={pathname === "/roadmap"}
              onClick={() => window.dispatchEvent(new Event("justnoted:open-roadmap"))}
            >
              <IconLayoutKanban size={20} />
            </RailButton>
            <RailButton
              label="Help"
              onClick={() => window.dispatchEvent(new Event("justnoted:open-help"))}
            >
              <IconHelp size={20} />
            </RailButton>
            <RailButton
              label="Settings"
              active={pathname === "/settings"}
              onClick={() => window.dispatchEvent(new Event("justnoted:open-settings"))}
            >
              <IconAdjustmentsHorizontal size={20} />
            </RailButton>
            <RailButton label="New note" accent onClick={onNewNote}>
              <IconPlus size={20} />
            </RailButton>
            {/* Account switcher (design surface 12), or a log-in entry point
                in the same slot when signed out. */}
            {isAuthenticated ? (
              <div className="mt-1.5">
                <AccountMenu />
              </div>
            ) : (
              <FullPageLink
                href="/get-access"
                aria-label="Log in"
                title="Log in"
                className="mt-1.5 w-[26px] h-[26px] rounded-full flex items-center justify-center bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90 transition-opacity"
              >
                <IconDoorEnter size={15} />
              </FullPageLink>
            )}
          </nav>

          {/* Notebook tree (Level 1 + Level 2). Its own content column, shown on
              /notebooks routes in place of the notes list (spec §3). */}
          {onNotebooksRoute && (
            <div className="flex-1 flex flex-col min-w-0 relative bg-[var(--color-panel)]">
              <NotebookTree />
            </div>
          )}

          {/* Notes content column. NOT rendered on routed full-screen views
              (settings/admin/roadmap/pricing/tools/info) or notebook routes, so
              the notes-list markup ("All Notes", "Nothing written yet") never
              reaches the server HTML of a public page — server and client match,
              and there's no SEO noise. Marked inert while collapsed so nothing
              inside is focusable while clipped off-screen. */}
          {!isRoutedView && !onNotebooksRoute && (
          <div
            className="flex-1 flex flex-col min-w-0 relative"
            inert={!listOpen}
          >
            {/* View header */}
            <div className="flex items-center justify-between px-3 h-[52px] flex-none border-b border-[var(--color-hairline-soft)]">
              {railView === "notes" && notebookChain.length > 0 ? (
                <nav className="flex items-center gap-1 min-w-0 text-sm font-semibold" aria-label="Breadcrumb">
                  {notebookChain.length < 3 ? (
                    <>
                      <button
                        onClick={() => setActiveNotebookId(null)}
                        className="shrink-0 text-[var(--color-ink-4)] hover:text-[var(--color-ink-1)] transition-colors"
                      >
                        All
                      </button>
                      {notebookChain.map((nb, i) => (
                        <React.Fragment key={nb.id}>
                          <span className="shrink-0 text-[var(--color-ink-6)]">›</span>
                          {i === notebookChain.length - 1 ? (
                            <span className="min-w-0 truncate text-[var(--color-ink-1)]">{nb.name}</span>
                          ) : (
                            <button
                              onClick={() => setActiveNotebookId(nb.id)}
                              className="min-w-0 truncate text-[var(--color-ink-4)] hover:text-[var(--color-ink-1)] transition-colors"
                            >
                              {nb.name}
                            </button>
                          )}
                        </React.Fragment>
                      ))}
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => setActiveNotebookId(notebookChain[notebookChain.length - 2].id)}
                        title="Up one level"
                        className="shrink-0 text-[var(--color-ink-4)] hover:text-[var(--color-ink-1)] transition-colors"
                      >
                        …
                      </button>
                      <span className="shrink-0 text-[var(--color-ink-6)]">›</span>
                      <span className="min-w-0 truncate text-[var(--color-ink-1)]">
                        {notebookChain[notebookChain.length - 1].name}
                      </span>
                    </>
                  )}
                </nav>
              ) : (
                <h2 className="text-[22px] md:text-sm font-semibold text-[var(--color-ink-1)] tracking-tight truncate">
                  {railView === "notebooks"
                    ? "Notebooks"
                    : railView === "tags"
                      ? "Tags"
                      : railView === "shared"
                        ? "Shared"
                        : viewContextName}
                </h2>
              )}
              {railView === "notes" && hasActiveFilters && (
                <button
                  onClick={clearFilters}
                  className="text-xs text-[var(--color-accent-text)] hover:text-[var(--color-accent-deep)] flex items-center gap-1 transition-colors flex-none"
                >
                  <IconFilterOff size={12} />
                  Clear
                </button>
              )}
              {railView === "notebooks" && (
                <button
                  onClick={() => window.dispatchEvent(new Event("justnoted:open-notebooks-grid"))}
                  title="Browse as grid"
                  aria-label="Browse notebooks as grid"
                  className="flex items-center gap-1 text-label text-[var(--color-ink-4)] hover:text-[var(--color-ink-1)] transition-colors flex-none"
                >
                  <IconLayoutGrid size={14} />
                  Grid
                </button>
              )}
            </div>

            {/* ===== NOTES VIEW ===== */}
            {railView === "notes" && (
            <>
          {/* Search */}
          <div className="px-3 py-3 border-b border-[var(--color-hairline-soft)]">
            <div className="relative">
              <IconSearch
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-5)]"
              />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search notes..."
                value={localSearchQuery}
                onChange={handleSearchChange}
                className="w-full pl-9 pr-9 py-3 md:py-2 text-base md:text-sm bg-[var(--color-raised-soft)] rounded-[var(--radius-md)] border border-transparent focus:border-[var(--color-accent-fill)] focus:bg-[var(--color-raised)] focus:outline-none transition-all duration-[var(--duration-fast)] text-[var(--color-ink-1)] placeholder:text-[var(--color-ink-5)]"
              />
              {localSearchQuery && (
                <button
                  onClick={handleClearSearch}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-5)] hover:text-[var(--color-ink-3)]"
                >
                  <IconX size={14} />
                </button>
              )}
            </div>
            {/* Three inline controls: sort · source · filter (design). On mobile
                the row scrolls horizontally with 44px targets. */}
            <div className="mt-2 flex items-center gap-1.5 flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mx-3 px-3 md:mx-0 md:px-0 md:flex-wrap md:overflow-visible">
              <Dropdown
                placement="bottom-start"
                trigger={
                  <button className="shrink-0 flex items-center gap-1 px-3 h-11 md:px-2 md:h-7 rounded-[var(--radius-6)] text-[12px] border border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)] transition-colors">
                    {SORT_OPTIONS.find((o) => o.value === sortBy)?.label}
                    <IconChevronDown size={12} className="opacity-60" />
                  </button>
                }
              >
                {SORT_OPTIONS.map((o) => (
                  <DropdownItem key={o.value} onClick={() => setSortBy(o.value)}>{o.label}</DropdownItem>
                ))}
              </Dropdown>

              <Dropdown
                placement="bottom-start"
                trigger={
                  <button
                    className={`shrink-0 flex items-center gap-1 px-3 h-11 md:px-2 md:h-7 rounded-[var(--radius-6)] text-[12px] border transition-colors ${
                      filterSource !== "all"
                        ? "border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
                        : "border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
                    }`}
                  >
                    {/* Closed, "All" alone would be unclear: say what it's all of. */}
                    {filterSource === "all" ? "All sources" : SOURCE_OPTIONS.find((o) => o.value === filterSource)?.label}
                    <IconChevronDown size={12} className="opacity-60" />
                  </button>
                }
              >
                {SOURCE_OPTIONS.map((o) => (
                  <DropdownItem key={o.value} onClick={() => setFilterSource(o.value)}>{o.label}</DropdownItem>
                ))}
              </Dropdown>

              <button
                onClick={() => setFilterSheetOpen(true)}
                className={`shrink-0 flex items-center gap-1 px-3 h-11 md:px-2 md:h-7 rounded-[var(--radius-6)] text-[12px] border transition-colors ${
                  filterPinned !== "all" || activeNotebookId !== null || filterTagIds.length > 0
                    ? "border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
                    : "border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
                }`}
              >
                <IconAdjustmentsHorizontal size={13} />
                Filter
                {(filterPinned !== "all" ? 1 : 0) + (filterTagIds.length > 0 ? 1 : 0) > 0 && (
                  <span className="ml-0.5">· {(filterPinned !== "all" ? 1 : 0) + (filterTagIds.length > 0 ? 1 : 0)}</span>
                )}
              </button>

              {/* Select — enter multi-select to move/delete several notes at once.
                  Only cloud (Supabase) notes are selectable, so gate on auth. */}
              {isAuthenticated && (
                <button
                  onClick={handleToggleSelectMode}
                  className={`shrink-0 flex items-center gap-1 px-3 h-11 md:px-2 md:h-7 rounded-[var(--radius-6)] text-[12px] border transition-colors ${
                    selectMode
                      ? "border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
                      : "border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
                  }`}
                >
                  <IconCheckbox size={13} />
                  {selectMode ? "Done" : "Select"}
                </button>
              )}
            </div>
          </div>

          {/* Notes List */}
          <div className="flex-1 overflow-y-auto scrollbar-thin">
            {filteredNotes.length === 0 ? (
              <div className="px-4 py-10 text-center">
                {hasActiveFilters ? (
                  <>
                    <h3 className="font-[family-name:var(--font-editor)] text-[19px] font-medium text-[var(--color-ink)]">
                      {searchQuery ? `No notes match “${searchQuery}”` : "No notes match your filters"}
                    </h3>
                    <p className="mt-1.5 text-[12.5px] leading-[1.5] text-[var(--color-ink-4)]">
                      {(() => {
                        const total = notes.filter((n) => !n.deletedAt).length;
                        return `Clearing filters shows ${total} note${total !== 1 ? "s" : ""}.`;
                      })()}
                    </p>
                    <button
                      onClick={clearFilters}
                      className="mt-3 h-7 px-3 rounded-[var(--radius-7)] text-[12px] font-medium border border-[var(--color-border-control)] text-[var(--color-ink-2)] hover:bg-[var(--color-raised-soft)] transition-colors"
                    >
                      Clear filters
                    </button>
                  </>
                ) : (
                  <>
                    <h3 className="font-[family-name:var(--font-editor)] text-[19px] font-medium text-[var(--color-ink)]">
                      Nothing written yet
                    </h3>
                    <p className="mt-1.5 text-[12.5px] leading-[1.5] text-[var(--color-ink-4)]">
                      Your notes will appear here, newest first. Press <Shortcut keys={["Mod", "J"]} /> to start one.
                    </p>
                    <button
                      onClick={onNewNote}
                      className="mt-3 inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-7)] text-[12.5px] font-semibold bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90 transition-opacity"
                    >
                      <IconPlus size={14} stroke={2} />
                      New note
                    </button>
                  </>
                )}
              </div>
            ) : (
              <ul className="flex flex-col px-1 py-1 gap-0.5">
                {filteredNotes.map((note, noteIndex) => {
                  const isSelected = selectedNoteIds.has(note.id);
                  const isActive = activeNoteId === note.id;
                  const shortcutKey = noteIndex < 9 ? noteIndex + 1 : noteIndex === 9 ? 0 : null;

                  return (
                  <li
                    key={note.id}
                    // Always draggable (a note can be dropped on a notebook in
                    // the tree / grid); reordering only in the Manual sort.
                    draggable={!selectMode}
                    onDragStart={(e) => {
                      setDraggedNoteId(note.id);
                      e.dataTransfer.effectAllowed = "move";
                      // Payload so cross-component drop targets (e.g. the
                      // notebooks grid) can identify the note being dragged.
                      e.dataTransfer.setData("application/x-jn-note", note.id);
                    }}
                    onDragOver={(e) => {
                      if (!canReorder || !draggedNoteId) return;
                      e.preventDefault();
                      if (note.id !== draggedNoteId) setDragOverNoteId(note.id);
                    }}
                    onDragLeave={() => setDragOverNoteId(null)}
                    onDrop={(e) => {
                      setDragOverNoteId(null);
                      if (!canReorder || !draggedNoteId) return;
                      e.preventDefault();
                      const dragged = draggedNoteId;
                      setDraggedNoteId(null);
                      if (dragged === note.id) return;
                      // Moves it within the full manual list (so hidden notes'
                      // orders never collide) and saves what changed.
                      onReorderNote?.(dragged, note.id);
                    }}
                    onDragEnd={() => { setDraggedNoteId(null); setDragOverNoteId(null); }}
                    className={dragOverNoteId === note.id ? "border-t border-[var(--color-accent-text)]" : ""}
                  >
                    <SwipeableRow
                      isPinned={!!note.isPinned}
                      disabled={selectMode}
                      onDelete={() => setDeleteNoteId(note.id)}
                      onPin={() => onTogglePin?.(note.id, !note.isPinned)}
                      onMove={() => setMoveNoteId(note.id)}
                      onLongPress={() => {
                        if (note.source === "supabase") {
                          setSelectMode(true);
                          setSelectedNoteIds(new Set([note.id]));
                        }
                      }}
                    >
                    <div
                      data-note-card={note.id}
                      data-active={isActive ? "true" : undefined}
                      className={`group/note relative w-full px-2.5 py-3 md:px-2 md:py-2 text-left transition-colors duration-[var(--duration-fast)] rounded-[var(--radius-8)] border ${
                        draggedNoteId === note.id ? "opacity-40" : ""
                      } ${
                        isSelected || isActive
                          ? "bg-[var(--color-accent-tint)] border-[var(--color-accent-tint-border)]"
                          : "border-transparent hover:bg-[var(--color-raised-soft)]"
                      }`}
                    >
                      {shortcutKey !== null && !selectMode && (
                        <span className="absolute top-1 right-1 text-label font-mono text-[var(--color-ink-5)] opacity-0 group-hover/note:opacity-100 transition-opacity" title={shortcutLabel("Mod", "Alt", String(shortcutKey))}>
                          {shortcutKey}
                        </span>
                      )}
                      {/* Drag handle — absolute so it doesn't consume left space */}
                      {canReorder && (
                        <div className="absolute left-0.5 top-3 cursor-grab opacity-0 group-hover/note:opacity-30 transition-opacity">
                          <IconGripVertical size={10} />
                        </div>
                      )}
                      <div className="flex items-start gap-1.5">
                        {selectMode && (
                          <div className="flex-shrink-0 pt-0.5" onClick={() => handleToggleNoteSelection(note.id)}>
                            {note.source === "supabase" ? (
                              isSelected ? (
                                <IconSquareCheck size={16} className="text-[var(--color-accent-text)]" />
                              ) : (
                                <IconSquare size={16} className="text-[var(--color-ink-5)]" />
                              )
                            ) : (
                              <IconSquare size={16} className="text-[var(--color-hairline)]" />
                            )}
                          </div>
                        )}
                        <NoteCard
                          note={note}
                          notebooks={notebooks}
                          tags={tags}
                          noteTagMap={noteTagMap}
                          isSaving={isSaving.has(note.id)}
                          onOpen={() => {
                            // Read selectMode from the ref (not the captured
                            // render value) so a memoised row still toggles
                            // selection when tapped in select mode.
                            if (selectModeRef.current && note.source === "supabase") {
                              handleToggleNoteSelection(note.id);
                            } else {
                              handleNoteClick(note.id);
                            }
                          }}
                          onStorageInfo={(id) => setStorageInfoNoteId(id)}
                          onNotebookClick={(nbId) => {
                            setActiveNotebookId(nbId);
                            setRailView("notes");
                          }}
                        />
                        {/* Tags — cloud notes only (tags attach to a server note id).
                            Hover-reveal on desktop like Delete; always visible on
                            mobile since there's no hover and no swipe gesture for it. */}
                        {!selectMode && note.source === "supabase" && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="flex-shrink-0 text-[var(--color-ink-5)] opacity-100 md:opacity-0 md:group-hover/note:opacity-100 transition-opacity"
                          >
                            <TagPicker noteId={note.id} />
                          </div>
                        )}
                        {/* Delete — appears on hover (desktop); swipe on mobile is the follow-up */}
                        {!selectMode && (
                          <button
                            onClick={(e) => { e.stopPropagation(); setDeleteNoteId(note.id); }}
                            className="hidden md:block flex-shrink-0 p-1.5 rounded-[var(--radius-6)] text-[var(--color-ink-5)] hover:text-[var(--color-danger-strong)] hover:bg-[var(--color-raised-soft)] md:opacity-0 md:group-hover/note:opacity-100 transition-opacity"
                            aria-label="Delete note"
                            title="Delete"
                          >
                            <IconTrash size={15} />
                          </button>
                        )}
                      </div>

                    </div>
                    </SwipeableRow>
                  </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Bulk Action Bar */}
          {selectMode && (
            <BulkActionBar
              selectedNoteIds={selectedNoteIds}
              onClearSelection={handleClearSelection}
              onAssignComplete={handleBulkAssignComplete}
              onBulkDelete={onBulkDelete}
            />
          )}

          {/* Writing-session "words today" / streak indicator removed — the
             per-session/daily stats behind it are unreliable. Daily goals and
             streaks return as a dedicated sub-phase with proper per-note daily
             tracking (see docs/notebooks-redesign-plan.md, Open Question f). The
             hook + component remain in the tree for that work. */}

          {/* Footer */}
          {!selectMode && (
            <div className="px-3 py-2.5 border-t border-[var(--color-hairline-soft)] flex items-center justify-between text-meta text-[var(--color-ink-5)]">
              <span>
                {notes.length} note{notes.length !== 1 ? "s" : ""}
                {hasActiveFilters && ` · ${filteredNotes.length} shown`}
              </span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => onOpenTrash?.()}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-[var(--radius-6)] hover:text-[var(--color-ink-1)] hover:bg-[var(--color-raised-soft)] transition-colors"
                  title="Trash"
                >
                  <IconTrash size={12} />
                  Trash
                </button>
                <button
                  onClick={() => {
                    import("@/utils/export-notes").then(({ exportAsMarkdownZip }) => {
                      exportAsMarkdownZip(notes);
                    });
                  }}
                  className="px-2 py-1.5 rounded-[var(--radius-6)] hover:text-[var(--color-ink-1)] hover:bg-[var(--color-raised-soft)] transition-colors"
                  title="Export all notes"
                >
                  Export All
                </button>
              </div>
            </div>
          )}
            </>
            )}

            {/* ===== NOTEBOOKS VIEW ===== */}
            {railView === "notebooks" && isAuthenticated && (
              <NotebookNavList
                onNewNotebook={handleNewNotebook}
                onEditNotebook={handleEditNotebook}
                onDeleteNotebook={handleDeleteNotebookFromSwitcher}
                onSelected={() => setRailView("notes")}
              />
            )}

            {/* ===== TAGS VIEW ===== */}
            {railView === "tags" && isAuthenticated && (
              <div className="flex-1 overflow-y-auto scrollbar-thin px-3 py-3">
                <div className="text-meta text-[var(--color-ink-5)] mb-2">Filter notes by tag</div>
                <TagFilter />
              </div>
            )}

            {/* ===== SHARED VIEW ===== */}
            {railView === "shared" && isAuthenticated && (
              <SharedNavList onOpen={(sc) => onOpenShared?.(sc)} onOpenOwned={handleNoteClick} activeShortcode={activeShortcode} activeNoteId={activeNoteId} />
            )}

            {/* ===== FILTER SHEET (mobile) / MODAL (desktop) ===== */}
            <div
              className={`fixed inset-0 z-50 flex items-end md:items-center justify-center ${filterSheetOpen ? "" : "pointer-events-none"}`}
              aria-hidden={!filterSheetOpen}
            >
              <div
                className={`absolute inset-0 bg-[var(--color-bg-overlay)] transition-opacity duration-[var(--duration-normal)] ${filterSheetOpen ? "opacity-100" : "opacity-0"}`}
                onClick={() => setFilterSheetOpen(false)}
              />
              <div
                className={`relative w-full md:w-[440px] md:max-w-[92vw] max-h-[85vh] bg-[var(--color-raised)] border-t md:border border-[var(--color-hairline)] rounded-t-[var(--radius-xl)] md:rounded-[var(--radius-xl)] shadow-[var(--shadow-lg)] transition-all duration-[var(--duration-slow)] flex flex-col ${filterSheetOpen ? "translate-y-0 opacity-100 md:scale-100" : "translate-y-full opacity-100 md:translate-y-0 md:opacity-0 md:scale-95"}`}
                style={{ transitionTimingFunction: "var(--ease-spring)" }}
              >
                <div className="mx-auto mt-2.5 mb-1 h-1 w-10 rounded-full bg-[var(--color-hairline)]" />
                <div className="flex items-center justify-between px-4 py-2">
                  <h3 className="text-sm font-semibold text-[var(--color-ink-1)]">Filter &amp; sort</h3>
                  <div className="flex items-center gap-3">
                    {hasActiveFilters && (
                      <button
                        onClick={clearFilters}
                        className="text-xs text-[var(--color-accent-text)] hover:text-[var(--color-accent-deep)] flex items-center gap-1"
                      >
                        <IconFilterOff size={12} /> Clear
                      </button>
                    )}
                    <button
                      onClick={() => setFilterSheetOpen(false)}
                      className="text-[var(--color-ink-5)] hover:text-[var(--color-ink-1)]"
                      aria-label="Close filters"
                    >
                      <IconX size={18} />
                    </button>
                  </div>
                </div>
                <div className="overflow-y-auto scrollbar-thin px-4 pb-5 pt-1 space-y-4">
                  {/* Sort */}
                  <div>
                    <div className="text-label font-medium uppercase tracking-wider text-[var(--color-ink-5)] mb-2">Sort</div>
                    <div className="flex flex-wrap gap-2">
                      {SORT_OPTIONS.map((o) => (
                        <FilterButton key={o.value} active={sortBy === o.value} onClick={() => setSortBy(o.value)}>
                          {o.label}
                        </FilterButton>
                      ))}
                    </div>
                  </div>
                  {/* Source */}
                  <div>
                    <div className="text-label font-medium uppercase tracking-wider text-[var(--color-ink-5)] mb-2">Source</div>
                    <div className="flex flex-wrap gap-2">
                      {SOURCE_OPTIONS.filter((o) => o.value !== "cloud" || isAuthenticated).map((o) => (
                        <FilterButton key={o.value} active={filterSource === o.value} onClick={() => setFilterSource(o.value)}>
                          {o.value === "local" && <IconDeviceDesktop size={14} />}
                          {o.value === "cloud" && <IconCloud size={14} />}
                          {o.label}
                        </FilterButton>
                      ))}
                    </div>
                  </div>
                  {/* Pinned */}
                  <div>
                    <div className="text-label font-medium uppercase tracking-wider text-[var(--color-ink-5)] mb-2">Pinned</div>
                    <div className="flex flex-wrap gap-2">
                      {PINNED_OPTIONS.map((o) => (
                        <FilterButton key={o.value} active={filterPinned === o.value} onClick={() => setFilterPinned(o.value)}>
                          {o.value === "pinned" && <IconPinFilled size={14} />}
                          {o.value === "unpinned" && <IconPin size={14} />}
                          {o.label}
                        </FilterButton>
                      ))}
                    </div>
                  </div>
                  {/* Tags */}
                  {isAuthenticated && tagChoiceCount > 0 && (
                    <div>
                      <div className="text-label font-medium uppercase tracking-wider text-[var(--color-ink-5)] mb-2">Tags</div>
                      <TagFilter />
                    </div>
                  )}
                  {/* Bulk actions */}
                  {isAuthenticated && (
                    <div className="pt-1">
                      <button
                        onClick={() => { handleToggleSelectMode(); setFilterSheetOpen(false); }}
                        className={`flex items-center gap-2 px-3 py-2 text-xs rounded-[var(--radius-md)] transition-colors ${
                          selectMode
                            ? "bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)]"
                            : "bg-[var(--color-raised-soft)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
                        }`}
                      >
                        <IconCheckbox size={14} />
                        {selectMode ? "Exit bulk actions" : "Bulk actions"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          )}
        </div>
      </aside>

      {/* Notebook Modal */}
      <NotebookModal
        isOpen={isNotebookModalOpen}
        onClose={handleCloseNotebookModal}
        notebook={editingNotebook}
        notebooks={notebooks}
        parentIsHidden={
          editingNotebook?.parentId
            ? notebooks.find((nb) => nb.id === editingNotebook.parentId)?.isHidden ?? false
            : false
        }
        onSave={handleSaveNotebook}
        onDelete={editingNotebook ? handleDeleteNotebook : undefined}
      />

      <ConfirmModal
        open={!!deleteNoteId}
        onClose={() => setDeleteNoteId(null)}
        onConfirm={() => {
          if (deleteNoteId) {
            onDeleteNote?.(deleteNoteId);
            setDeleteNoteId(null);
          }
        }}
        title="Delete note"
        message={`Delete "${deleteNoteTitle}"? This can't be undone.`}
        confirmText="Delete"
        destructive
      />

      {/* Storage & status — opened from a note's status dot or Local/Cloud badge.
          Explains the dot colour and Local vs Cloud, and offers to move storage.
          Replaces the old move-prompt overlay (which was easy to open by accident
          and awkward to dismiss). */}
      {(() => {
        const note = storageInfoNoteId ? notes.find((n) => n.id === storageInfoNoteId) : null;
        const isCloud = note?.source === "supabase";
        const saving = note ? isSaving.has(note.id) : false;
        const conflict = note ? /conflicted copy/i.test(note.title || "") : false;
        const statusLabel = saving
          ? "Saving…"
          : conflict
            ? "Conflicted copy"
            : isCloud
              ? "Saved to cloud"
              : "Saved on this device";
        const statusColor = saving
          ? "var(--color-warning)"
          : conflict
            ? "var(--color-danger-strong)"
            : isCloud
              ? "#3DA35D"
              : "var(--color-ink-6)";
        const statusDesc = saving
          ? "Your latest changes are being saved right now."
          : conflict
            ? "Two versions of this note diverged. Open it to review and merge."
            : isCloud
              ? "This note is saved to your account and backed up across your devices."
              : "This note is saved in this browser on this device only.";
        const needsAuth = !isCloud && !isAuthenticated;
        return (
          <Modal open={!!note} onClose={() => setStorageInfoNoteId(null)} title="Storage & status" size="sm">
            {note && (
              <div className="space-y-4 text-[13px] text-[var(--color-ink-2)] leading-relaxed">
                {/* What the status dot means for this note */}
                <div className="flex items-start gap-2.5">
                  <span className="w-2 h-2 rounded-full shrink-0 mt-1.5" style={{ backgroundColor: statusColor }} />
                  <p>
                    <span className="font-medium text-[var(--color-ink-1)]">{statusLabel}</span>: {statusDesc}
                  </p>
                </div>

                <div className="h-px bg-[var(--color-hairline-soft)]" />

                {/* Local vs Cloud */}
                <div className="flex items-start gap-2">
                  <IconDeviceDesktop size={16} className="mt-0.5 text-[var(--color-warning)] shrink-0" />
                  <p>
                    <span className="font-medium text-[var(--color-ink-1)]">Local</span>: kept only in this
                    browser on this device. Fast and private, but it won't show up on your other devices and
                    can be lost if you clear site data.
                  </p>
                </div>
                <div className="flex items-start gap-2">
                  <IconCloud size={16} className="mt-0.5 text-[var(--color-info)] shrink-0" />
                  <p>
                    <span className="font-medium text-[var(--color-ink-1)]">Cloud</span>: synced to your
                    account, so it's backed up and available on every device you sign in to. Needs a free
                    account.
                  </p>
                </div>
                <p className="text-[12px] text-[var(--color-ink-5)]">
                  Moving a note keeps its title and content. It only changes where it's stored.
                </p>

                {/* Action: move storage (or sign in, if Cloud needs an account) */}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    onClick={() => setStorageInfoNoteId(null)}
                    className="px-3 py-1.5 text-[12px] font-medium rounded-[var(--radius-6)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)] transition-colors"
                  >
                    Close
                  </button>
                  {needsAuth ? (
                    <FullPageLink
                      href="/get-access"
                      className="px-3 py-1.5 text-[12px] font-medium rounded-[var(--radius-6)] bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90 transition-opacity"
                    >
                      Sign in to use Cloud
                    </FullPageLink>
                  ) : (
                    <button
                      onClick={() => {
                        onTransferNote?.(note.id, isCloud ? "redis" : "supabase");
                        setStorageInfoNoteId(null);
                      }}
                      className="px-3 py-1.5 text-[12px] font-medium rounded-[var(--radius-6)] bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90 transition-opacity"
                    >
                      Move to {isCloud ? "Local" : "Cloud"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </Modal>
        );
      })()}

      {/* Move-to-notebook sheet (mobile swipe-right → Move) */}
      <div
        className={`fixed inset-0 z-50 flex items-end md:items-center justify-center ${moveNoteId ? "" : "pointer-events-none"}`}
        aria-hidden={!moveNoteId}
      >
        <div
          className={`absolute inset-0 bg-[var(--color-bg-overlay)] transition-opacity duration-[var(--duration-normal)] ${moveNoteId ? "opacity-100" : "opacity-0"}`}
          onClick={() => setMoveNoteId(null)}
        />
        <div
          role={moveNoteId ? "dialog" : undefined}
          aria-modal={moveNoteId ? true : undefined}
          aria-label={moveNoteId ? "Move to notebook" : undefined}
          className={`relative w-full md:w-[420px] md:max-w-[92vw] max-h-[80vh] bg-[var(--color-raised)] border-t md:border border-[var(--color-hairline)] rounded-t-[var(--radius-xl)] md:rounded-[var(--radius-xl)] shadow-[var(--shadow-lg)] transition-all duration-[var(--duration-slow)] flex flex-col ${moveNoteId ? "translate-y-0 opacity-100 md:scale-100" : "translate-y-full opacity-100 md:translate-y-0 md:opacity-0 md:scale-95"}`}
          style={{ transitionTimingFunction: "var(--ease-spring)" }}
        >
          <div className="mx-auto mt-2.5 mb-1 h-1 w-10 rounded-full bg-[var(--color-hairline)]" />
          <div className="flex items-center justify-between px-4 py-2">
            <h3 className="text-sm font-semibold text-[var(--color-ink-1)]">Move to notebook</h3>
            <button
              onClick={() => setMoveNoteId(null)}
              className="text-[var(--color-ink-5)] hover:text-[var(--color-ink-1)]"
              aria-label="Close"
            >
              <IconX size={18} />
            </button>
          </div>
          <div className="overflow-y-auto scrollbar-thin px-2 pb-5 pt-1">
            {moveNoteId && (
              <NotebookMoveMenu
                notebooks={notebooks}
                currentNotebookId={notes.find((n) => n.id === moveNoteId)?.notebookId ?? null}
                onMove={(notebookId) => {
                  onMoveNote?.(moveNoteId, notebookId);
                  setMoveNoteId(null);
                }}
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// Rail navigation button
function RailButton({
  children,
  label,
  active,
  accent,
  badge,
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  active?: boolean;
  accent?: boolean;
  badge?: number;
  onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={`relative w-10 h-10 flex items-center justify-center rounded-[var(--radius-9)] transition-colors duration-[var(--duration-fast)] ${
        active
          ? "bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
          : accent
            ? "bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90"
            : "text-[var(--color-ink-5)] hover:bg-[var(--color-raised-soft)] hover:text-[var(--color-ink-1)]"
      }`}
    >
      {/* 2×22 teal indicator on the rail's outer edge when active */}
      {active && (
        <span className="pointer-events-none absolute -left-2 top-1/2 -translate-y-1/2 h-[22px] w-[2px] rounded-[2px] bg-[var(--color-accent-text)]" />
      )}
      {children}
      {badge && badge > 0 ? (
        <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 flex items-center justify-center text-label font-semibold rounded-full bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)]">
          {badge}
        </span>
      ) : null}
    </button>
  );
}

// Filter button component
function FilterButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-2.5 py-1.5 text-xs rounded-[var(--radius-md)] flex items-center gap-1 transition-colors duration-[var(--duration-fast)] ${
        active
          ? "bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)]"
          : "bg-[var(--color-raised-soft)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
      }`}
    >
      {children}
    </button>
  );
}
