// src/stores/notes-store.ts
import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { CombinedNote, NoteSource } from "@/types/combined-notes";
import { Notebook } from "@/types/notebook";
import { Tag } from "@/types/tag";
import { TocHeading } from "@/lib/toc-parser";
import { filterAndSortNotes } from "@/lib/filter-notes";
import { hidePendingDeletes, isPendingDelete } from "@/utils/pending-deletes";
import { DEFAULT_SORT } from "@justnoted/core/list-options";
import { readListPrefs, writeListSort, writeListTags } from "@/lib/list-prefs";

// Deleted note with timestamp for undo functionality
interface DeletedNote {
  note: CombinedNote;
  deletedAt: number;
  timeoutId?: NodeJS.Timeout;
  /** Undo was tried and failed; the toast offers another try and stays until
   *  then (or until dismissed). */
  restoreFailed?: boolean;
}

// Active notebook filter type: null = "All Notes", "loose" = unassigned notes, uuid = specific notebook
type ActiveNotebookFilter = string | null;

interface NotesStore {
  // ========== User State ==========
  userId: string | null;
  isAuthenticated: boolean;

  // ========== Notes State ==========
  notes: CombinedNote[];
  isLoading: boolean;
  // False from page load until the first server reconciliation completes. Gates
  // the editor read-only during that window so a stale cached note can't be
  // edited and then overwrite newer cloud content (last-write-wins).
  hasServerSynced: boolean;
  animating: boolean;
  newNoteId: string | null;
  // One-shot request to focus a note's editor body (caret at end) once it
  // mounts — set by keyboard note switching (E1). The nonce lets a repeat
  // request for the same note re-fire. Focus only: it never touches content.
  editorFocusRequest: { noteId: string; nonce: number } | null;
  isReorderingInProgress: boolean;
  transferringNoteId: string | null;
  lastUpdateTimestamp: number;
  creationError: boolean;
  transferError: boolean;
  isSaving: Map<string, boolean>;
  isEditing: Map<string, boolean>;
  saveError: Map<string, boolean>;

  // ========== Notebook State ==========
  notebooks: Notebook[];
  activeNotebookId: ActiveNotebookFilter; // null = "All Notes", "loose" = loose notes, uuid = specific notebook
  notebooksLoading: boolean;
  notebookCounts: Record<string, number>; // notebook id -> note count
  looseNotesCount: number;

  // ========== ToC State ==========
  tocVisible: boolean;
  tocHeadings: TocHeading[];
  activeHeadingId: string | null;

  // ========== Split View State ==========
  splitViewEnabled: boolean;
  splitViewDirection: "horizontal" | "vertical";
  referenceNoteId: string | null;
  referenceNoteEditable: boolean;
  splitPaneSizes: [number, number]; // percentages [main, reference]

  // ========== UI State ==========
  sidebarOpen: boolean;
  activeNoteId: string | null;
  searchQuery: string;
  filterSource: "all" | "local" | "cloud";
  filterPinned: "all" | "pinned" | "unpinned";
  sortBy: "manual" | "edited" | "created" | "title" | "notebook";
  setSortBy: (sort: NotesStore["sortBy"]) => void;
  /** Whose sort + tag filter are loaded (null = guest); undefined until the
   *  account is known. Writes are remembered only once it is. */
  listPrefsAccount: string | null | undefined;
  /** Load an account's remembered sort + tag filter (null = guest). A no-op
   *  for the account already loaded. */
  loadListPrefs: (account: string | null) => void;

  // ========== Tags State ==========
  tags: Tag[];
  noteTagMap: Record<string, string[]>;
  tagsLoading: boolean;
  filterTagIds: string[];
  /** One tag id per (note shared with me, tag) row of shared_note_tags: tags
   *  used only there are not "my" tags in the Notes view (core myTags). */
  sharedTagIds: string[];

  // ========== Undo Delete ==========
  recentlyDeleted: DeletedNote | null;

  // ========== User Actions ==========
  setUserId: (userId: string | null) => void;
  setAuthenticated: (authenticated: boolean) => void;

  // ========== Notes Actions ==========
  setNotes: (notes: CombinedNote[]) => void;
  setLoading: (loading: boolean) => void;
  setServerSynced: (synced: boolean) => void;
  setAnimating: (animating: boolean) => void;
  setNewNoteId: (id: string | null) => void;
  requestEditorFocus: (noteId: string) => void;
  clearEditorFocusRequest: (nonce: number) => void;
  setReordering: (reordering: boolean) => void;
  setTransferring: (id: string | null) => void;
  markUpdated: () => void;
  setCreationError: (error: boolean) => void;
  setTransferError: (error: boolean) => void;
  setSaving: (noteId: string, saving: boolean) => void;
  setEditing: (noteId: string, editing: boolean) => void;
  setSaveError: (noteId: string, hasError: boolean) => void;

  // ========== UI Actions ==========
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setActiveNoteId: (id: string | null) => void;
  setSearchQuery: (query: string) => void;
  setFilterSource: (filter: "all" | "local" | "cloud") => void;
  setFilterPinned: (filter: "all" | "pinned" | "unpinned") => void;
  clearFilters: () => void;

  // ========== Notebook Actions ==========
  setNotebooks: (notebooks: Notebook[]) => void;
  setActiveNotebookId: (id: ActiveNotebookFilter) => void;
  setNotebooksLoading: (loading: boolean) => void;
  addNotebook: (notebook: Notebook) => void;
  updateNotebook: (id: string, updates: Partial<Notebook>) => void;
  removeNotebook: (id: string) => void;
  updateNotebookCounts: (counts: Record<string, number>, looseCount: number) => void;
  recalculateNotebookCounts: () => void;

  // ========== ToC Actions ==========
  setTocVisible: (visible: boolean) => void;
  toggleToc: () => void;
  setTocHeadings: (headings: TocHeading[]) => void;
  setActiveHeadingId: (id: string | null) => void;

  // ========== Split View Actions ==========
  setSplitViewEnabled: (enabled: boolean) => void;
  toggleSplitView: () => void;
  setSplitViewDirection: (direction: "horizontal" | "vertical") => void;
  setReferenceNoteId: (noteId: string | null) => void;
  setReferenceNoteEditable: (editable: boolean) => void;
  setSplitPaneSizes: (sizes: [number, number]) => void;

  // ========== Optimistic Updates ==========
  optimisticUpdateNote: (noteId: string, updates: Partial<CombinedNote>) => void;
  optimisticAddNote: (note: CombinedNote) => void;
  optimisticDeleteNote: (noteId: string) => void;
  removeNote: (noteId: string) => void;
  optimisticReorderNotes: (notes: CombinedNote[]) => void;

  // ========== Undo Delete ==========
  setRecentlyDeleted: (note: CombinedNote | null, timeoutId?: NodeJS.Timeout, opts?: { restoreFailed?: boolean }) => void;
  clearRecentlyDeleted: () => void;
  restoreDeletedNote: () => CombinedNote | null;
  /** Undo a delete: show `note` again (replacing its tombstone, or adding it
   *  back if a refresh already dropped it). */
  reinstateNote: (note: CombinedNote) => void;

  // ========== Tags Actions ==========
  setTags: (tags: Tag[]) => void;
  addTag: (tag: Tag) => void;
  updateTagInStore: (id: string, updates: Partial<Tag>) => void;
  removeTag: (id: string) => void;
  setNoteTagMap: (map: Record<string, string[]>) => void;
  assignTagToNoteInStore: (noteId: string, tagId: string) => void;
  removeTagFromNoteInStore: (noteId: string, tagId: string) => void;
  setFilterTagIds: (tagIds: string[]) => void;
  setTagsLoading: (loading: boolean) => void;
  setSharedTagIds: (ids: string[]) => void;
  /** A tag put on / taken off a note shared with me (one row each). */
  addSharedTagUse: (tagId: string) => void;
  removeSharedTagUse: (tagId: string) => void;

  // ========== Sync ==========
  syncFromBackend: (notes: CombinedNote[]) => void;
  mergeWithBackend: (notes: CombinedNote[]) => void;

  // ========== Computed/Selectors ==========
  getFilteredNotes: () => CombinedNote[];
}

export const useNotesStore = create<NotesStore>()(
  subscribeWithSelector((set, get) => ({
    // ========== Initial User State ==========
    userId: null,
    isAuthenticated: false,

    // ========== Initial Notes State ==========
    notes: [],
    isLoading: true,
    hasServerSynced: false,
    animating: false,
    newNoteId: null,
    editorFocusRequest: null,
    isReorderingInProgress: false,
    transferringNoteId: null,
    lastUpdateTimestamp: Date.now(),
    creationError: false,
    transferError: false,
    isSaving: new Map(),
    isEditing: new Map(),
    saveError: new Map(),

    // ========== Initial Notebook State ==========
    notebooks: [],
    activeNotebookId: null,
    notebooksLoading: false,
    notebookCounts: {},
    looseNotesCount: 0,

    // ========== Initial ToC State ==========
    tocVisible: typeof window !== "undefined"
      ? localStorage.getItem("tocVisible") === "true"
      : false,
    tocHeadings: [],
    activeHeadingId: null,

    // ========== Initial Split View State ==========
    splitViewEnabled: false,
    splitViewDirection: typeof window !== "undefined"
      ? (localStorage.getItem("splitViewDirection") as "horizontal" | "vertical") || "horizontal"
      : "horizontal",
    referenceNoteId: typeof window !== "undefined"
      ? localStorage.getItem("referenceNoteId")
      : null,
    referenceNoteEditable: typeof window !== "undefined"
      ? localStorage.getItem("referenceNoteEditable") === "true"
      : false,
    splitPaneSizes: typeof window !== "undefined"
      ? (() => {
          try {
            return JSON.parse(localStorage.getItem("splitPaneSizes") || "[50, 50]") as [number, number];
          } catch {
            return [50, 50] as [number, number];
          }
        })()
      : [50, 50],

    // ========== Initial UI State ==========
    sidebarOpen: true,
    activeNoteId: null,
    searchQuery: "",
    filterSource: "all",
    filterPinned: "all",
    // Remembered per account (lib/list-prefs), loaded by loadListPrefs once
    // the signed-in account (or guest) is known — use-notes-sync does that.
    sortBy: DEFAULT_SORT,
    setSortBy: (sort) => {
      const account = get().listPrefsAccount;
      if (account !== undefined) writeListSort(account, sort);
      set({ sortBy: sort });
    },
    listPrefsAccount: undefined,
    loadListPrefs: (account) => {
      if (get().listPrefsAccount === account) return;
      const prefs = readListPrefs(account);
      set({ listPrefsAccount: account, sortBy: prefs.sortBy, filterTagIds: prefs.filterTagIds });
    },

    // ========== Initial Tags State ==========
    tags: [],
    noteTagMap: {},
    tagsLoading: false,
    filterTagIds: [],
    sharedTagIds: [],

    // ========== Initial Undo State ==========
    recentlyDeleted: null,

    // ========== User Actions ==========
    setUserId: (userId) => set({ userId }),
    setAuthenticated: (isAuthenticated) => set({ isAuthenticated }),

    // ========== Notes Actions ==========
    setNotes: (notes) => set({ notes }),
    setLoading: (isLoading) => set({ isLoading }),
    setServerSynced: (hasServerSynced) => set({ hasServerSynced }),
    setAnimating: (animating) => set({ animating }),
    setNewNoteId: (newNoteId) => set({ newNoteId }),
    requestEditorFocus: (noteId) =>
      set((s) => ({
        editorFocusRequest: { noteId, nonce: (s.editorFocusRequest?.nonce ?? 0) + 1 },
      })),
    // Only clear the request we handled — a newer one may have arrived since.
    clearEditorFocusRequest: (nonce) =>
      set((s) =>
        s.editorFocusRequest?.nonce === nonce ? { editorFocusRequest: null } : {},
      ),
    setReordering: (isReorderingInProgress) => set({ isReorderingInProgress }),
    setTransferring: (transferringNoteId) => set({ transferringNoteId }),
    markUpdated: () => set({ lastUpdateTimestamp: Date.now() }),

    setCreationError: (creationError) => {
      set({ creationError });
      if (creationError) {
        setTimeout(() => set({ creationError: false }), 3000);
      }
    },

    setTransferError: (transferError) => {
      set({ transferError });
      if (transferError) {
        setTimeout(() => set({ transferError: false }), 3000);
      }
    },

    setSaving: (noteId, saving) => {
      const { isSaving } = get();
      const currentValue = isSaving.has(noteId);
      if (saving === currentValue) return;

      set((state) => {
        const newSaving = new Map(state.isSaving);
        if (saving) {
          newSaving.set(noteId, true);
        } else {
          newSaving.delete(noteId);
        }
        return { isSaving: newSaving };
      });
    },

    setEditing: (noteId, editing) => {
      // A deleted note is never "being edited" (a closing editor's last emission
      // must not hold off refreshes — see utils/pending-deletes).
      if (editing && isPendingDelete(noteId)) return;
      const { isEditing } = get();
      const currentValue = isEditing.has(noteId);
      if (editing === currentValue) return;

      set((state) => {
        const newEditing = new Map(state.isEditing);
        if (editing) {
          newEditing.set(noteId, true);
        } else {
          newEditing.delete(noteId);
        }
        return { isEditing: newEditing };
      });
    },

    setSaveError: (noteId, hasError) => {
      set((state) => {
        const newSaveError = new Map(state.saveError);
        if (hasError) {
          newSaveError.set(noteId, true);
        } else {
          newSaveError.delete(noteId);
        }
        return { saveError: newSaveError };
      });
    },

    // ========== UI Actions ==========
    toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
    setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
    setActiveNoteId: (activeNoteId) => set({ activeNoteId }),
    setSearchQuery: (searchQuery) => set({ searchQuery }),
    setFilterSource: (filterSource) => set({ filterSource }),
    setFilterPinned: (filterPinned) => set({ filterPinned }),
    clearFilters: () => set({ searchQuery: "", filterSource: "all", filterPinned: "all", activeNotebookId: null, filterTagIds: [] }),

    // ========== Notebook Actions ==========
    setNotebooks: (notebooks) => set({ notebooks }),
    setActiveNotebookId: (activeNotebookId) => set({ activeNotebookId }),
    setNotebooksLoading: (notebooksLoading) => set({ notebooksLoading }),

    addNotebook: (notebook) => {
      set((state) => ({
        notebooks: [...state.notebooks, notebook],
      }));
    },

    updateNotebook: (id, updates) => {
      set((state) => ({
        notebooks: state.notebooks.map((nb) =>
          nb.id === id ? { ...nb, ...updates, updatedAt: Date.now() } : nb
        ),
      }));
    },

    removeNotebook: (id) => {
      set((state) => ({
        notebooks: state.notebooks.filter((nb) => nb.id !== id),
        // If the deleted notebook was active, go back to "All Notes"
        activeNotebookId: state.activeNotebookId === id ? null : state.activeNotebookId,
      }));
    },

    updateNotebookCounts: (counts, looseCount) => {
      set({ notebookCounts: counts, looseNotesCount: looseCount });
    },

    recalculateNotebookCounts: () => {
      const { notes } = get();
      const counts: Record<string, number> = {};
      let looseCount = 0;

      for (const note of notes) {
        // Only count Supabase notes for notebook counts
        if (note.source === "supabase") {
          if (note.notebookId) {
            counts[note.notebookId] = (counts[note.notebookId] || 0) + 1;
          } else {
            looseCount++;
          }
        }
      }

      set({ notebookCounts: counts, looseNotesCount: looseCount });
    },

    // ========== ToC Actions ==========
    setTocVisible: (tocVisible) => {
      if (typeof window !== "undefined") {
        localStorage.setItem("tocVisible", String(tocVisible));
      }
      set({ tocVisible });
    },
    toggleToc: () => {
      const newValue = !get().tocVisible;
      if (typeof window !== "undefined") {
        localStorage.setItem("tocVisible", String(newValue));
      }
      set({ tocVisible: newValue });
    },
    setTocHeadings: (tocHeadings) => set({ tocHeadings }),
    setActiveHeadingId: (activeHeadingId) => set({ activeHeadingId }),

    // ========== Split View Actions ==========
    setSplitViewEnabled: (splitViewEnabled) => set({ splitViewEnabled }),
    toggleSplitView: () => set((state) => ({ splitViewEnabled: !state.splitViewEnabled })),
    setSplitViewDirection: (splitViewDirection) => {
      if (typeof window !== "undefined") {
        localStorage.setItem("splitViewDirection", splitViewDirection);
      }
      set({ splitViewDirection });
    },
    setReferenceNoteId: (referenceNoteId) => {
      if (typeof window !== "undefined") {
        if (referenceNoteId) {
          localStorage.setItem("referenceNoteId", referenceNoteId);
        } else {
          localStorage.removeItem("referenceNoteId");
        }
      }
      set({ referenceNoteId });
    },
    setReferenceNoteEditable: (referenceNoteEditable) => {
      if (typeof window !== "undefined") {
        localStorage.setItem("referenceNoteEditable", String(referenceNoteEditable));
      }
      set({ referenceNoteEditable });
    },
    setSplitPaneSizes: (splitPaneSizes) => {
      if (typeof window !== "undefined") {
        localStorage.setItem("splitPaneSizes", JSON.stringify(splitPaneSizes));
      }
      set({ splitPaneSizes });
    },

    // ========== Optimistic Updates ==========
    optimisticUpdateNote: (noteId, updates) => {
      set((state) => ({
        notes: state.notes.map((note) =>
          note.id === noteId
            // updatedAt defaults to now for user edits, but a caller applying
            // server data (realtime UPDATE, refreshSingleNote, create result)
            // passes the real server updatedAt in `updates`, which must win —
            // otherwise merge/realtime "which version is newer" checks corrupt.
            ? { ...note, updatedAt: Date.now(), ...updates }
            : note
        ),
        lastUpdateTimestamp: Date.now(),
      }));
    },

    optimisticAddNote: (note) => {
      set((state) => ({
        notes: [...state.notes, note],
        lastUpdateTimestamp: Date.now(),
      }));
    },

    optimisticDeleteNote: (noteId) => {
      set((state) => ({
        notes: state.notes.map((note) =>
          note.id === noteId
            ? { ...note, deletedAt: Date.now() }
            : note
        ),
        lastUpdateTimestamp: Date.now(),
      }));
    },

    // Hard-remove a note from the list entirely (not a tombstone). Used when a
    // note has been moved elsewhere (transfer) and its old entry must vanish
    // immediately rather than linger as a soft-deleted duplicate.
    removeNote: (noteId) => {
      set((state) => ({
        notes: state.notes.filter((note) => note.id !== noteId),
        lastUpdateTimestamp: Date.now(),
      }));
    },

    optimisticReorderNotes: (notes) => {
      set({
        notes,
        lastUpdateTimestamp: Date.now(),
      });
    },

    // ========== Undo Delete ==========
    setRecentlyDeleted: (note, timeoutId, opts) => {
      const { recentlyDeleted } = get();
      // Clear previous timeout if exists
      if (recentlyDeleted?.timeoutId) {
        clearTimeout(recentlyDeleted.timeoutId);
      }

      if (note) {
        set({
          recentlyDeleted: {
            note,
            deletedAt: Date.now(),
            timeoutId,
            restoreFailed: !!opts?.restoreFailed,
          },
        });
      } else {
        set({ recentlyDeleted: null });
      }
    },

    clearRecentlyDeleted: () => {
      const { recentlyDeleted } = get();
      if (recentlyDeleted?.timeoutId) {
        clearTimeout(recentlyDeleted.timeoutId);
      }
      set({ recentlyDeleted: null });
    },

    restoreDeletedNote: () => {
      const { recentlyDeleted, notes } = get();
      if (!recentlyDeleted) return null;

      const restoredNote = recentlyDeleted.note;

      if (recentlyDeleted.timeoutId) {
        clearTimeout(recentlyDeleted.timeoutId);
      }

      // Clear deletedAt on the note to restore it
      set({
        notes: notes.map((n) =>
          n.id === restoredNote.id ? { ...n, deletedAt: null } : n
        ),
        recentlyDeleted: null,
        lastUpdateTimestamp: Date.now(),
      });

      return restoredNote;
    },

    reinstateNote: (note) => {
      set((state) => {
        const restored = { ...note, deletedAt: null };
        const has = state.notes.some((n) => n.id === note.id);
        return {
          notes: has
            ? state.notes.map((n) => (n.id === note.id ? restored : n))
            : [restored, ...state.notes],
          lastUpdateTimestamp: Date.now(),
        };
      });
    },

    // ========== Tags Actions ==========
    // A remembered tag filter may name a tag deleted elsewhere since: drop it
    // once the tag list arrives (not on an empty list — a failed load reads as
    // one), so it can't hide every note with nothing on screen to clear it.
    setTags: (tags) => {
      const { filterTagIds } = get();
      const known = new Set(tags.map((t) => t.id));
      const kept = tags.length > 0 ? filterTagIds.filter((id) => known.has(id)) : filterTagIds;
      set(kept.length !== filterTagIds.length ? { tags, filterTagIds: kept } : { tags });
    },
    addTag: (tag) => set((state) => ({ tags: [...state.tags, tag] })),
    updateTagInStore: (id, updates) =>
      set((state) => ({
        tags: state.tags.map((t) => (t.id === id ? { ...t, ...updates } : t)),
      })),
    removeTag: (id) =>
      set((state) => ({
        tags: state.tags.filter((t) => t.id !== id),
        noteTagMap: Object.fromEntries(
          Object.entries(state.noteTagMap).map(([noteId, tagIds]) => [
            noteId,
            tagIds.filter((tid) => tid !== id),
          ]),
        ),
        filterTagIds: state.filterTagIds.filter((tid) => tid !== id),
        sharedTagIds: state.sharedTagIds.filter((tid) => tid !== id),
      })),
    setNoteTagMap: (noteTagMap) => set({ noteTagMap }),
    assignTagToNoteInStore: (noteId, tagId) =>
      set((state) => {
        const current = state.noteTagMap[noteId] || [];
        if (current.includes(tagId)) return state;
        return {
          noteTagMap: { ...state.noteTagMap, [noteId]: [...current, tagId] },
        };
      }),
    removeTagFromNoteInStore: (noteId, tagId) =>
      set((state) => {
        const current = state.noteTagMap[noteId] || [];
        return {
          noteTagMap: {
            ...state.noteTagMap,
            [noteId]: current.filter((tid) => tid !== tagId),
          },
        };
      }),
    setFilterTagIds: (filterTagIds) => set({ filterTagIds }),
    setTagsLoading: (tagsLoading) => set({ tagsLoading }),
    setSharedTagIds: (sharedTagIds) => set({ sharedTagIds }),
    addSharedTagUse: (tagId) => set((state) => ({ sharedTagIds: [...state.sharedTagIds, tagId] })),
    removeSharedTagUse: (tagId) =>
      set((state) => {
        const i = state.sharedTagIds.indexOf(tagId);
        if (i < 0) return state;
        const next = [...state.sharedTagIds];
        next.splice(i, 1);
        return { sharedTagIds: next };
      }),

    // ========== Sync ==========
    // Both commits keep notes this device deleted hidden until the server has
    // confirmed the delete — server data read before (or racing) the delete
    // still has them live. See utils/pending-deletes.
    syncFromBackend: (notes) => {
      set({
        notes: hidePendingDeletes(notes),
        lastUpdateTimestamp: Date.now(),
      });
    },

    mergeWithBackend: (incoming) => {
      const backendNotes = hidePendingDeletes(incoming);
      set((state) => {
        const { isSaving, isEditing } = state;
        const inFlight = (id: string) => isSaving.has(id) || isEditing.has(id);

        if (isSaving.size === 0 && isEditing.size === 0) {
          return {
            notes: backendNotes,
            lastUpdateTimestamp: Date.now(),
          };
        }

        const backendIds = new Set(backendNotes.map((n) => n.id));

        const mergedNotes = backendNotes.map((backendNote) => {
          if (inFlight(backendNote.id)) {
            const localNote = state.notes.find((n) => n.id === backendNote.id);
            return localNote || backendNote;
          }
          return backendNote;
        });

        // Preserve notes that are actively being saved/edited but haven't landed
        // on the backend yet (freshly created / created offline). Without this a
        // refresh that fires mid-edit silently drops them. We deliberately keep
        // ONLY in-flight notes — a local note that is not in-flight and missing
        // from the backend was likely deleted elsewhere, so we must not resurrect it.
        const inFlightLocalOnly = state.notes.filter(
          (n) => !backendIds.has(n.id) && inFlight(n.id),
        );

        return {
          notes: hidePendingDeletes(
            inFlightLocalOnly.length ? [...mergedNotes, ...inFlightLocalOnly] : mergedNotes,
          ),
          lastUpdateTimestamp: Date.now(),
        };
      });
    },

    // ========== Computed/Selectors ==========
    getFilteredNotes: () => {
      const { notes, searchQuery, filterSource, filterPinned, activeNotebookId, filterTagIds, noteTagMap, notebooks, sortBy } = get();
      // Logic lives in the shared helper so the sidebar list, the split-view
      // picker, and anything else apply identical filtering/sorting.
      return filterAndSortNotes(notes, notebooks, noteTagMap, {
        searchQuery,
        filterSource,
        filterPinned,
        activeNotebookId,
        filterTagIds,
        sortBy,
      });
    },
  }))
);

// Remember the tag filter for the loaded account whenever it changes (covers
// removeTag too). Before the account is known nothing is written.
function persistTags(tagIds: string[]): void {
  const account = useNotesStore.getState().listPrefsAccount;
  if (account !== undefined) writeListTags(account, tagIds);
}
useNotesStore.subscribe(
  (s) => s.filterTagIds,
  (ids, prev) => {
    if (ids !== prev) persistTags(ids);
  },
);

// Memoized filtered notes cache
let _filteredNotesCache: CombinedNote[] = [];
let _filteredNotesCacheKey = "";

function computeFilteredNotesCacheKey(state: {
  notes: CombinedNote[];
  searchQuery: string;
  filterSource: string;
  filterPinned: string;
  activeNotebookId: string | null;
  filterTagIds: string[];
  noteTagMap: Record<string, string[]>;
  sortBy: string;
  notebooks: Notebook[];
}): string {
  const noteTagFingerprint = Object.keys(state.noteTagMap).length;
  // Per-note fingerprint MUST include deletedAt: optimisticDeleteNote/restore
  // change deletedAt without bumping updatedAt, so omitting it left deleted or
  // restored notes rendering from a stale cache. sortBy and the notebook
  // hidden-state fingerprint must be here too — both change the filtered output.
  const noteFingerprint = state.notes
    .map((n) => n.id + n.isPinned + n.source + n.notebookId + n.updatedAt + n.deletedAt + ":" + n.order)
    .join(",");
  const notebookFingerprint = state.notebooks
    .map((nb) => nb.id + nb.isHidden + nb.showHiddenChildren + nb.parentId)
    .join(",");
  return `${state.notes.length}:${noteFingerprint}:${state.searchQuery}:${state.filterSource}:${state.filterPinned}:${state.activeNotebookId}:${state.filterTagIds.join(",")}:${noteTagFingerprint}:${state.sortBy}:${notebookFingerprint}`;
}

// Selector hooks for better performance
export const useFilteredNotes = () =>
  useNotesStore((state) => {
    const cacheKey = computeFilteredNotesCacheKey(state);
    if (cacheKey === _filteredNotesCacheKey) {
      return _filteredNotesCache;
    }
    const result = state.getFilteredNotes();
    _filteredNotesCacheKey = cacheKey;
    _filteredNotesCache = result;
    return result;
  });
export const useNoteById = (noteId: string | null | undefined) =>
  useNotesStore((state) =>
    noteId ? state.notes.find((n) => n.id === noteId) : undefined,
  );
export const useNotebooks = () => useNotesStore((state) => state.notebooks);
export const useActiveNotebook = () =>
  useNotesStore((state) =>
    state.activeNotebookId && state.activeNotebookId !== "loose"
      ? state.notebooks.find((nb) => nb.id === state.activeNotebookId)
      : null
  );
