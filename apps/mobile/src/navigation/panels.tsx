// The drawer's side panels (stage 1): Notes, Notebooks, Shared.
import {
  buildNotebookTree,
  countNotesByNotebook,
  filterAndSortNotes,
  listNotes,
  formatWhen,
  isPrivateNotebook,
  notebookDotColour,
  notesCountLabel,
  SHOW_PRIVATE_NOTEBOOKS_KEY,
  type CombinedNote,
  type Notebook,
} from "@justnoted/core";
import { listPreview } from "../lib/list-preview";
import {
  IconChevronDown,
  IconChevronRight,
  IconDots,
  IconFileOff,
  IconLayoutGrid,
  IconLock,
  IconNote,
  IconPin,
  IconPlus,
  IconMicrophone,
  IconSearch,
  IconAdjustmentsHorizontal,

  IconTrash,
  IconX,
  IconChecks,
  IconCircle,
  IconCircleCheckFilled,
} from "@/components/icons";
import { BulkBar } from "@/components/bulk-actions";
import { pruneSelection, selectedNotes, toggleId } from "@/lib/bulk-select";
import { NewNotebookSheet, NotebookActionsSheet } from "@/components/notebook-sheets";
import { TagChip } from "@/components/tag-picker";
import * as haptics from "@/lib/haptics";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
// Gesture-handler's ScrollView: its sideways scroll wins over the drawer's own pan.
import { ScrollView } from "react-native-gesture-handler";
import { DEFAULT_LIST } from "@/lib/notes";
import { notebookCapLabel, pruneTagFilter, tagsOfNote } from "@/lib/notebook-rules";
import { useDrawer } from "@/navigation/drawer";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";
import { NoteStatusDot } from "@/components/note-status-dot";
import { NoteMenu } from "@/components/note-menu";
import { DragReorderProvider, DragRow, useDragReorder } from "@/components/drag-reorder";
import { ListFilterSheet } from "@/components/list-filter-sheet";
import {
  activeFilterCount,
  DEFAULT_SORT,
  listPrefKey,
  parseSortBy,
  parseTagIds,
  PINNED_CHIP,
  SORT_LABELS,
  SOURCE_CHIP,
  tagChoices,
  type FilterPinned,
  type FilterSource,
  type SortBy,
} from "@/lib/list-filter";

export function NotesPanel({
  notebookId,
  onClearNotebook,
  onOpen,
  onNewNote,
  onSpeak,
}: {
  notebookId: NotebookFilter;
  onClearNotebook: () => void;
  onOpen: (note: CombinedNote) => void;
  onNewNote: () => void;
  /** "Speak a note" (null: switched off). */
  onSpeak: (() => void) | null;
}) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [menuNote, setMenuNote] = useState<CombinedNote | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Selection mode (bulk actions): the selected note ids, or null when not selecting.
  const [selecting, setSelecting] = useState<Set<string> | null>(null);
  // Sort and the tag filter: remembered per account (the web's keys, in
  // this phone's prefs); source and pinned last for the session, as on the web.
  const drawer = useDrawer();
  const account = notes.accountId;
  const [sort, setSortState] = useState<SortBy>(() => parseSortBy(notes.getPref(listPrefKey("sort", account))));
  const [tagFilter, setTagFilterState] = useState<string[]>(() => parseTagIds(notes.getPref(listPrefKey("tags", account))));
  const [source, setSource] = useState<FilterSource>("all");
  const [pinned, setPinned] = useState<FilterPinned>("all");
  const [filterOpen, setFilterOpen] = useState(false);
  useEffect(() => {
    setSortState(parseSortBy(notes.getPref(listPrefKey("sort", account))));
    setTagFilterState(parseTagIds(notes.getPref(listPrefKey("tags", account))));
    setSource("all");
    setPinned("all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);
  const setSort = (v: SortBy) => {
    setSortState(v);
    notes.setPref(listPrefKey("sort", account), v === DEFAULT_SORT ? null : v);
  };
  const setTagFilter = (ids: string[]) => {
    setTagFilterState(ids);
    notes.setPref(listPrefKey("tags", account), ids.length ? JSON.stringify(ids) : null);
  };
  // Only tags the account still has (another account's, or deleted ones, drop out).
  const activeTags = useMemo(() => pruneTagFilter(tagFilter, notes.tags), [tagFilter, notes.tags]);
  const filterCount = activeFilterCount({ sort, source, pinned, tagIds: activeTags });
  // Manual sort: hold a note and drag it to reorder (the web's drag); a hold
  // without moving opens its menu, as a long-press does in the other sorts.
  const manual = sort === "manual";
  const drag = useDragReorder<CombinedNote>({
    enabled: manual && !selecting,
    onDrop: (id, targetId) => notes.reorder(id, targetId),
    onHold: (id) => {
      const n = notes.getNote(id);
      if (n) {
        setMenuNote(n);
        setMenuOpen(true);
      }
    },
  });
  const clearAll = () => {
    setTagFilter([]);
    setSort(DEFAULT_SORT);
    setSource("all");
    setPinned("all");
  };

  // Search, the notebook filter, the tag filter (any of the chosen tags) and
  // the sort: the web's own rules (core listNotes, over the loaded notes).
  const list = useMemo(
    () =>
      listNotes(notes.notes, notes.notebooks, notes.noteTags, {
        ...DEFAULT_LIST,
        searchQuery: query,
        activeNotebookId: notebookId,
        filterTagIds: activeTags,
        filterSource: source,
        filterPinned: pinned,
        sortBy: sort,
      }),
    [notes.notes, notes.notebooks, notes.noteTags, query, notebookId, activeTags, sort, source, pinned],
  );
  // The sheet's tags: most used first; inside a notebook only the ones used there.
  const tagList = useMemo(() => {
    const scopeIds = (
      notebookId
        ? filterAndSortNotes(notes.notes, notes.notebooks, {}, { ...DEFAULT_LIST, activeNotebookId: notebookId })
        : notes.notes.filter((n) => n.source === "supabase")
    ).map((n) => n.id);
    return tagChoices(notes.tags, notes.noteTags, scopeIds, { inNotebook: !!notebookId, selected: activeTags });
  }, [notes.notes, notes.notebooks, notes.tags, notes.noteTags, notebookId, activeTags]);
  // The filtered notebook was deleted (here or elsewhere): back to all notes.
  const missing = !!notebookId && notebookId !== "loose" && !notes.loading && !notes.notebooks.some((nb) => nb.id === notebookId);
  useEffect(() => {
    if (missing) onClearNotebook();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing]);
  const notebookName =
    notebookId === "loose" ? "Loose notes" : notebookId ? notes.notebooks.find((nb) => nb.id === notebookId)?.name ?? "Notebook" : null;
  // Selected notes that left the list (deleted, filtered away) drop out; another account ends selecting.
  useEffect(() => {
    setSelecting((sel) => (sel ? pruneSelection(sel, list) : sel));
  }, [list]);
  useEffect(() => setSelecting(null), [account]);
  const selectedList = selecting ? selectedNotes(list, selecting) : [];

  return (
    <View style={s.panel}>
      {selecting ? (
        <View style={s.head}>
          <Pressable onPress={() => setSelecting(null)} accessibilityRole="button" accessibilityLabel="Stop selecting" hitSlop={8} style={s.headBtn} testID="bulk-cancel">
            <IconX size={22} color={theme.colors.ink2} />
          </Pressable>
          <Text style={s.heading} accessibilityRole="header" accessibilityLiveRegion="polite">
            {selecting.size} selected
          </Text>
          <Pressable
            onPress={() => setSelecting(selecting.size === list.length ? new Set() : new Set(list.map((n) => n.id)))}
            accessibilityRole="button"
            hitSlop={8}
            style={s.headBtn}
          >
            <Text style={s.selectAll}>{selecting.size === list.length && list.length > 0 ? "None" : "All"}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={s.head}>
          <Text style={s.heading} accessibilityRole="header">
            {notebookName ?? "Notes"}
          </Text>
          <Pressable
            onPress={() => (haptics.select(), setSelecting(new Set()))}
            accessibilityRole="button"
            accessibilityLabel="Select notes"
            hitSlop={8}
            style={s.headBtn}
            disabled={list.length === 0}
            testID="notes-select"
          >
            <IconChecks size={22} color={list.length ? theme.colors.ink3 : theme.colors.ink5} strokeWidth={1.8} />
          </Pressable>
          <Pressable onPress={onNewNote} accessibilityRole="button" accessibilityLabel="New note" hitSlop={8} style={s.headBtn}>
            <IconPlus size={22} color={theme.colors.accentText} strokeWidth={2} />
          </Pressable>
        </View>
      )}
      {notebookName ? (
        <Pressable onPress={onClearNotebook} style={s.chip} accessibilityRole="button" accessibilityLabel="Show all notes">
          <Text style={s.chipText}>All notes</Text>
          <IconX size={14} color={theme.colors.accentText} />
        </Pressable>
      ) : null}
      {notes.accountLoading && !notes.loading ? (
        <View style={s.banner} accessibilityLabel="Loading your account's notes">
          <ActivityIndicator size="small" color={theme.colors.accentText} />
          <Text style={s.bannerText}>Loading your account's notes…</Text>
        </View>
      ) : null}
      <LocalNotice />
      <View style={s.searchRow}>
        <View style={[s.search, s.searchFlex]}>
          <IconSearch size={16} color={theme.colors.ink4} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search notes"
            placeholderTextColor={theme.colors.ink5}
            style={s.searchInput}
            returnKeyType="search"
            autoCorrect={false}
            accessibilityLabel="Search notes"
          />
        </View>
        <Pressable
          onPress={() => setFilterOpen(true)}
          style={({ pressed }) => [s.filterBtn, filterCount > 0 && s.filterBtnOn, pressed && s.rowPressed]}
          accessibilityRole="button"
          accessibilityLabel={filterCount ? `Sort and filter, ${filterCount} active` : "Sort and filter"}
          hitSlop={4}
        >
          <IconAdjustmentsHorizontal size={20} color={filterCount ? theme.colors.accentText : theme.colors.ink3} strokeWidth={1.8} />
          {filterCount ? (
            <View style={s.badge2}>
              <Text style={s.badge2Text}>{filterCount}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>
      {filterCount > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.tagRow} contentContainerStyle={s.tagRowContent} keyboardShouldPersistTaps="handled">
          {sort !== DEFAULT_SORT ? (
            <Pressable onPress={() => setSort(DEFAULT_SORT)} style={s.activeChip} accessibilityRole="button" accessibilityLabel={`Sorted by ${SORT_LABELS[sort]}. Back to Manual`} hitSlop={4}>
              <Text style={s.activeChipText}>{SORT_LABELS[sort]}</Text>
              <IconX size={12} color={theme.colors.ink3} />
            </Pressable>
          ) : null}
          {source !== "all" ? (
            <Pressable onPress={() => setSource("all")} style={s.activeChip} accessibilityRole="button" accessibilityLabel={`${SOURCE_CHIP[source]} notes only. Remove`} hitSlop={4}>
              <Text style={s.activeChipText}>{SOURCE_CHIP[source]}</Text>
              <IconX size={12} color={theme.colors.ink3} />
            </Pressable>
          ) : null}
          {pinned !== "all" ? (
            <Pressable onPress={() => setPinned("all")} style={s.activeChip} accessibilityRole="button" accessibilityLabel={`${PINNED_CHIP[pinned]} only. Remove`} hitSlop={4}>
              <Text style={s.activeChipText}>{PINNED_CHIP[pinned]}</Text>
              <IconX size={12} color={theme.colors.ink3} />
            </Pressable>
          ) : null}
          {activeTags.map((id) => {
            const t = notes.tags.find((x) => x.id === id);
            if (!t) return null;
            return (
              <Pressable key={id} onPress={() => setTagFilter(activeTags.filter((x) => x !== id))} style={s.activeChip} accessibilityRole="button" accessibilityLabel={`Tag ${t.name}. Remove`} hitSlop={4}>
                <View style={[s.chipDot, { backgroundColor: t.color }]} />
                <Text style={s.activeChipText}>{t.name}</Text>
                <IconX size={12} color={theme.colors.ink3} />
              </Pressable>
            );
          })}
          <Pressable
            onPress={clearAll}
            accessibilityRole="button"
            accessibilityLabel="Clear filters"
            hitSlop={6}
            style={s.tagAction}
          >
            <Text style={[s.tagActionText, { color: theme.colors.accentText }]}>Clear</Text>
          </Pressable>
        </ScrollView>
      ) : null}
      <ListFilterSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        sort={sort}
        onSort={setSort}
        source={source}
        onSource={setSource}
        pinned={pinned}
        onPinned={setPinned}
        showCloud={notes.signedIn}
        anyActive={filterCount > 0}
        choices={tagList}
        selected={activeTags}
        onToggleTag={(t) => setTagFilter(activeTags.includes(t.id) ? activeTags.filter((x) => x !== t.id) : [...activeTags, t.id])}
        onClear={clearAll}
        inNotebook={!!notebookId}
        onNavigate={drawer.close}
      />
      <View ref={drag.listView} style={{ flex: 1 }} collapsable={false}>
      <DragReorderProvider api={drag.api}>
      <FlatList
        {...drag.listProps}
        // The last note scrolls clear of the round mic button.
        contentContainerStyle={onSpeak && !selecting ? s.listAboveSpeak : undefined}
        data={list}
        keyExtractor={(n) => `${n.source}:${n.id}`}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await notes.refresh();
              setRefreshing(false);
            }}
            tintColor={theme.colors.accentText}
          />
        }
        ListEmptyComponent={
          notes.loading ? (
            <View style={s.loading} accessibilityLabel="Loading notes">
              <ActivityIndicator color={theme.colors.accentText} />
              <Text style={s.empty}>Loading your notes…</Text>
            </View>
          ) : (
            <Text style={s.empty}>{query || activeTags.length ? "No notes match." : "No notes yet."}</Text>
          )
        }
        renderItem={({ item }) => {
          const active = item.id === notes.activeNoteId;
          const tags = item.source === "supabase" ? tagsOfNote(item.id, notes.noteTags, notes.tags) : [];
          const checked = !!selecting?.has(item.id);
          return (
            <DragRow id={item.id}>
            <Pressable
              onPress={selecting ? () => (haptics.select(), setSelecting(toggleId(selecting, item.id))) : () => onOpen(item)}
              onLongPress={
                selecting
                  ? undefined
                  : manual
                  ? undefined
                  : () => {
                      setMenuNote(item);
                      setMenuOpen(true);
                    }
              }
              style={({ pressed }) => [s.row, (selecting ? checked : active) && s.rowActive, pressed && s.rowPressed]}
              accessibilityRole={selecting ? "checkbox" : "button"}
              accessibilityState={selecting ? { checked } : { selected: active }}
              accessibilityHint={selecting ? undefined : manual ? "Hold and drag to reorder; hold for actions" : "Long press for actions"}
              testID={`note-row-${item.id}`}
            >
              <View style={s.rowTop}>
                {selecting ? (
                  checked ? (
                    <IconCircleCheckFilled size={20} color={theme.colors.accentText} />
                  ) : (
                    <IconCircle size={20} color={theme.colors.ink4} strokeWidth={1.6} />
                  )
                ) : null}
                <NoteStatusDot note={item} />
                {item.isPinned ? <IconPin size={14} color={theme.colors.accentText} accessibilityLabel="Pinned" /> : null}
                <Text style={s.title} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
              </View>
              <Text style={s.preview} numberOfLines={2}>
                {listPreview(item, 160) || " "}
              </Text>
              <View style={s.metaRow}>
                <Text style={s.meta}>{formatWhen(item.updatedAt)}</Text>
                {notes.signedIn && item.source === "redis" ? <Text style={s.badge}>Local</Text> : null}
                {tags.map((t) => (
                  <TagChip key={t.id} tag={t} />
                ))}
              </View>
            </Pressable>
            </DragRow>
          );
        }}
      />
      </DragReorderProvider>
      {onSpeak && !selecting ? (
        <Pressable
          onPress={() => (haptics.tap(), onSpeak())}
          accessibilityRole="button"
          accessibilityLabel="Speak a note"
          hitSlop={6}
          style={({ pressed }) => [s.speak, pressed && s.speakPressed]}
          testID="speak-note"
        >
          <IconMicrophone size={22} color={theme.colors.accentOnFill} strokeWidth={1.9} />
        </Pressable>
      ) : null}
      </View>
      {selecting ? <BulkBar selected={selectedList} onDone={() => setSelecting(null)} /> : null}
      {menuNote ? (
        <NoteMenu
          note={notes.getNote(menuNote.id) ?? menuNote}
          visible={menuOpen}
          onClose={() => setMenuOpen(false)}
          onSelect={() => setSelecting(new Set([menuNote.id]))}
        />
      ) : null}
    </View>
  );
}

/**
 * Where local notes live, at the top of the list: not signed in, the notice
 * and a sign-in link; signed in with notes still only on this phone, the
 * same and a "move them" link.
 */
function LocalNotice() {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  if (notes.signedIn && notes.localCount === 0) return null;
  return (
    <View style={s.notice} accessibilityRole="text">
      <Text style={s.noticeText}>{LOCAL_NOTES_NOTICE}</Text>
      {notes.signedIn ? (
        <Pressable onPress={() => notes.moveLocalToAccount()} accessibilityRole="button" hitSlop={6}>
          <Text style={s.noticeLink}>
            Move {notes.localCount} {notes.localCount === 1 ? "note" : "notes"} to my account
          </Text>
        </Pressable>
      ) : (
        <Pressable onPress={() => router.push("/sign-in")} accessibilityRole="button" hitSlop={6}>
          <Text style={s.noticeLink}>Sign in</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Sticky at the bottom of the side panel (accounts; local notes have no Trash). */
export function TrashButton({ onPress }: { onPress?: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  if (!notes.signedIn) return null;
  return (
    <Pressable
      onPress={() => {
        onPress?.();
        router.push("/trash");
      }}
      style={({ pressed }) => [s.trash, pressed && s.rowPressed]}
      accessibilityRole="button"
      accessibilityLabel="Trash"
    >
      <IconTrash size={18} color={theme.colors.ink3} strokeWidth={1.8} />
      <Text style={s.trashText}>Trash</Text>
    </Pressable>
  );
}

/** Which list the Notes panel shows: all notes, loose notes, or one notebook (and its sections). */
export type NotebookFilter = null | "loose" | string;

const EXPANDED_PREF = "nbExpanded";

/**
 * The Notebooks panel, the web's structure (src/components/sidebar/notebook-tree.tsx):
 * All notes and Loose notes, a hairline, then the notebook tree. A chevron
 * expands a notebook with sections; the colour dot is the notebook's colour.
 * Rows: hairline between notebooks, the name in bold, "N notes" under it (the
 * web uses the same). At the bottom: + New Notebook (a sheet: name, colour,
 * private, parent), the notebooks grid, and a toggle that shows or hides
 * private notebooks, remembered on this phone. Long press a notebook (or its
 * "…") for its actions sheet. On a capped plan (Draft), "3 of 10 notebooks"
 * under the list. The tree itself is core's buildNotebookTree, shared with
 * the web.
 */
export function NotebooksPanel({ current, onPick }: { current: NotebookFilter; onPick: (filter: NotebookFilter) => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [showPrivate, setShowPrivate] = useState(() => notes.getPref(SHOW_PRIVATE_NOTEBOOKS_KEY) !== "0");
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(notes.getPref(EXPANDED_PREF) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const [asking, setAsking] = useState(false);
  const [actionsFor, setActionsFor] = useState<Notebook | null>(null);
  const drawer = useDrawer();

  const counts = useMemo(() => countNotesByNotebook(notes.notes), [notes.notes]);
  const tree = useMemo(
    () => buildNotebookTree(notes.notebooks, counts.byNotebook, { showPrivate }),
    [notes.notebooks, counts, showPrivate],
  );
  // The open notebook's parent stays expanded, so the current section shows.
  const currentParent = current && current !== "loose" ? notes.notebooks.find((nb) => nb.id === current)?.parentId ?? null : null;
  const isOpen = (id: string) => expanded.has(id) || id === currentParent;

  const toggleExpanded = (id: string) => {
    haptics.select();
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      notes.setPref(EXPANDED_PREF, JSON.stringify([...next]));
      return next;
    });
  };
  const toggleShowPrivate = () => {
    haptics.select();
    const next = !showPrivate;
    setShowPrivate(next);
    notes.setPref(SHOW_PRIVATE_NOTEBOOKS_KEY, next ? "1" : "0");
  };
  const newNotebook = () => {
    if (!notes.signedIn) {
      showAlert("Notebooks need an account", "Sign in to make notebooks and file notes in them.", [
        { text: "Not now", style: "cancel" },
        { text: "Sign in", onPress: () => router.push("/sign-in") },
      ]);
      return;
    }
    void notes.refreshPlan();
    setAsking(true);
  };
  const openActions = (nb: Notebook) => {
    haptics.tap();
    setActionsFor(nb);
  };

  type Item =
    | { kind: "all"; key: string }
    | { kind: "loose"; key: string }
    | { kind: "sep"; key: string }
    | { kind: "notebook"; key: string; nb: Notebook; count: number; sections: number; section: boolean };
  const items: Item[] = [{ kind: "all", key: "all" }];
  if (notes.signedIn) items.push({ kind: "loose", key: "loose" });
  if (tree.length) items.push({ kind: "sep", key: "sep" });
  for (const node of tree) {
    items.push({ kind: "notebook", key: node.notebook.id, nb: node.notebook, count: node.count, sections: node.sections.length, section: false });
    if (node.sections.length && isOpen(node.notebook.id)) {
      for (const c of node.sections) items.push({ kind: "notebook", key: c.notebook.id, nb: c.notebook, count: c.count, sections: 0, section: true });
    }
  }

  const hasPrivate = notes.notebooks.some(isPrivateNotebook);
  const cap = notes.signedIn ? notebookCapLabel(notes.plan, notes.notebooks.length) : null;

  return (
    <View style={s.panel}>
      <View style={s.head}>
        <Text style={s.heading} accessibilityRole="header">
          Notebooks
        </Text>
      </View>
      <FlatList
        data={items}
        keyExtractor={(it) => it.key}
        ListFooterComponent={
          <>
            {notes.signedIn && notes.notebooks.length === 0 ? (
              <Text style={s.empty}>No notebooks yet. Make one with New Notebook below.</Text>
            ) : !notes.signedIn ? (
              <Text style={s.empty}>Sign in to use notebooks.</Text>
            ) : tree.length === 0 && hasPrivate && !showPrivate ? (
              <Text style={s.empty}>Your notebooks are private. Show them with the lock button below.</Text>
            ) : null}
            {cap ? <Text style={s.cap}>{cap}</Text> : null}
          </>
        }
        renderItem={({ item }) => {
          if (item.kind === "sep") return <View style={s.treeSep} />;
          if (item.kind === "all" || item.kind === "loose") {
            const all = item.kind === "all";
            const on = all ? current === null : current === "loose";
            const Icon = all ? IconNote : IconFileOff;
            return (
              <Pressable
                onPress={() => onPick(all ? null : "loose")}
                style={({ pressed }) => [s.viewRow, on && s.rowActive, pressed && s.rowPressed]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <View style={s.chevronSlot} />
                <Icon size={16} color={theme.colors.ink4} strokeWidth={1.8} />
                <Text style={s.viewLabel}>{all ? "All notes" : "Loose notes"}</Text>
                <Text style={s.viewCount}>{all ? notes.notes.length : counts.loose}</Text>
              </Pressable>
            );
          }
          const { nb, count, sections, section } = item;
          const on = current === nb.id;
          const open = isOpen(nb.id);
          const dot = notebookDotColour(nb) ?? theme.colors.accentFill;
          const priv = isPrivateNotebook(nb);
          return (
            <View style={[s.nbRow, section && s.nbSection, on && s.rowActive]}>
              {sections > 0 ? (
                <Pressable
                  onPress={() => toggleExpanded(nb.id)}
                  style={s.chevronSlot}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${open ? "Collapse" : "Expand"} ${nb.name}`}
                  accessibilityState={{ expanded: open }}
                >
                  {open ? (
                    <IconChevronDown size={16} color={theme.colors.ink4} />
                  ) : (
                    <IconChevronRight size={16} color={theme.colors.ink4} />
                  )}
                </Pressable>
              ) : (
                <View style={s.chevronSlot} />
              )}
              <Pressable
                onPress={() => onPick(nb.id)}
                onLongPress={() => openActions(nb)}
                style={({ pressed }) => [s.nbMain, pressed && s.rowPressed]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${nb.name}${priv ? ", private" : ""}, ${notesCountLabel(count)}`}
                accessibilityHint="Long press for actions"
              >
                <View style={[s.dot, { backgroundColor: dot }]} />
                <View style={{ flex: 1 }}>
                  <View style={s.rowTop}>
                    <Text style={s.nbTitle} numberOfLines={1}>
                      {nb.name}
                    </Text>
                    {priv ? <IconLock size={14} color={theme.colors.ink4} /> : null}
                  </View>
                  <Text style={s.meta}>{notesCountLabel(count)}</Text>
                </View>
              </Pressable>
              <Pressable
                onPress={() => openActions(nb)}
                style={s.rowMore}
                hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={`${nb.name} actions`}
              >
                <IconDots size={18} color={theme.colors.ink4} />
              </Pressable>
            </View>
          );
        }}
      />
      <View style={s.nbFooter}>
        <Pressable
          onPress={newNotebook}
          style={({ pressed }) => [s.newNb, pressed && s.rowPressed]}
          accessibilityRole="button"
          accessibilityLabel="New Notebook"
        >
          <IconPlus size={18} color={theme.colors.ink3} strokeWidth={1.8} />
          <Text style={s.newNbText}>New Notebook</Text>
        </Pressable>
        {notes.signedIn ? (
          <Pressable
            onPress={() => {
              drawer.close();
              router.push("/notebooks");
            }}
            style={({ pressed }) => [s.privToggle, pressed && s.rowPressed]}
            accessibilityRole="button"
            accessibilityLabel="Notebooks grid"
            hitSlop={4}
          >
            <IconLayoutGrid size={18} color={theme.colors.ink3} strokeWidth={1.8} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={toggleShowPrivate}
          style={({ pressed }) => [s.privToggle, showPrivate && s.privToggleOn, pressed && s.rowPressed]}
          accessibilityRole="switch"
          accessibilityLabel="Show private notebooks"
          accessibilityState={{ checked: showPrivate }}
          hitSlop={4}
        >
          <IconLock size={18} color={showPrivate ? theme.colors.accentText : theme.colors.ink4} strokeWidth={1.8} />
        </Pressable>
      </View>
      <NewNotebookSheet visible={asking} onClose={() => setAsking(false)} showPrivate={showPrivate} />
      <NotebookActionsSheet
        notebook={actionsFor}
        showPrivate={showPrivate}
        onClose={() => setActionsFor(null)}
      />
    </View>
  );
}

// Notes shared with me: components/shared-panel.tsx.
export { SharedPanel } from "@/components/shared-panel";

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    sharedTags: { gap: space.xs, paddingHorizontal: space.lg, paddingBottom: space.sm },
    sharedStale: { color: colors.ink4, fontSize: type.meta, paddingHorizontal: space.lg, paddingBottom: space.sm },
    sharedRow: { paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    sharedRowOn: { backgroundColor: colors.accentTint },
    sharedTitle: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
    sharedMeta: { color: colors.ink4, fontSize: type.meta, marginTop: 2 },
    sharedRowTags: { flexDirection: "row", gap: space.xs, marginTop: space.xs },
    panel: { flex: 1, backgroundColor: colors.panel },
    head: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm },
    heading: { flex: 1, color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    headBtn: { padding: space.xs },
    selectAll: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      alignSelf: "flex-start",
      marginLeft: space.lg,
      marginBottom: space.sm,
      paddingHorizontal: space.sm,
      paddingVertical: 4,
      borderRadius: radius.sm,
      backgroundColor: colors.accentTint,
    },
    chipText: { color: colors.accentText, fontSize: type.label, fontWeight: "600" },
    search: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      marginHorizontal: space.lg,
      marginBottom: space.sm,
      paddingHorizontal: space.md,
      borderRadius: radius.md,
      backgroundColor: colors.raised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    searchInput: { flex: 1, paddingVertical: 8, color: colors.ink, fontSize: type.body },
    searchRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginHorizontal: space.lg, marginBottom: space.sm },
    searchFlex: { flex: 1, marginHorizontal: 0, marginBottom: 0 },
    filterBtn: {
      width: 40,
      height: 40,
      borderRadius: radius.md,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.raised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    filterBtnOn: { backgroundColor: colors.accentTint, borderColor: colors.accentTintBorder },
    badge2: {
      position: "absolute",
      top: -4,
      right: -4,
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      paddingHorizontal: 4,
      backgroundColor: colors.accentFill,
      alignItems: "center",
      justifyContent: "center",
    },
    badge2Text: { color: colors.accentOnFill, fontSize: 11, fontWeight: "700" },
    activeChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: space.sm,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.raised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    activeChipText: { color: colors.ink2, fontSize: type.label, fontWeight: "600" },
    chipDot: { width: 8, height: 8, borderRadius: 4 },
    row: { paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    rowActive: { backgroundColor: colors.accentTint },
    rowPressed: { backgroundColor: colors.raisedSoft },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.xs },
    title: { flex: 1, color: colors.ink, fontSize: type.title - 1, fontWeight: "600" },
    nbTitle: { flexShrink: 1, color: colors.ink, fontSize: type.title - 1, fontWeight: "600" },
    preview: { color: colors.ink3, fontSize: type.meta, marginTop: 2, lineHeight: 18 },
    metaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, rowGap: space.xs, marginTop: space.xs },
    meta: { color: colors.ink4, fontSize: type.label },
    badge: { color: colors.ink3, fontSize: type.label, fontWeight: "600", backgroundColor: colors.raisedSoft, paddingHorizontal: 6, borderRadius: 4 },
    loading: { alignItems: "center", gap: space.sm, marginTop: space.xxl },
    banner: { flexDirection: "row", alignItems: "center", gap: space.sm, marginHorizontal: space.lg, marginBottom: space.sm },
    bannerText: { color: colors.ink3, fontSize: type.meta },
    empty: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, marginHorizontal: space.xl, fontSize: type.meta, lineHeight: 19 },
    notice: {
      marginHorizontal: space.lg,
      marginBottom: space.sm,
      padding: space.md,
      borderRadius: radius.md,
      backgroundColor: colors.raisedSoft,
      gap: space.xs,
    },
    noticeText: { color: colors.ink3, fontSize: type.meta, lineHeight: 18 },
    noticeLink: { color: colors.accentText, fontSize: type.meta, fontWeight: "600" },
    trash: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
      backgroundColor: colors.panel,
    },
    listAboveSpeak: { paddingBottom: 76 },
    speak: {
      position: "absolute",
      right: space.lg,
      bottom: space.lg,
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accentFill,
      elevation: 4,
      shadowColor: "#000",
      shadowOpacity: 0.2,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
    },
    speakPressed: { opacity: 0.85 },
    trashText: { color: colors.ink2, fontSize: type.body },
    // Notebooks panel
    viewRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingLeft: space.sm, paddingRight: space.lg, paddingVertical: space.md },
    viewLabel: { flex: 1, color: colors.ink2, fontSize: type.body },
    viewCount: { color: colors.ink5, fontSize: type.meta },
    treeSep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginVertical: space.xs },
    chevronSlot: { width: 24, alignSelf: "stretch", alignItems: "center", justifyContent: "center" },
    nbRow: {
      flexDirection: "row",
      alignItems: "stretch",
      paddingLeft: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    nbSection: { paddingLeft: space.sm + 24 },
    nbMain: { flex: 1, flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: space.md, paddingRight: space.xs },
    dot: { width: 8, height: 8, borderRadius: 2, marginTop: 7 },
    nbFooter: {
      flexDirection: "row",
      gap: space.sm,
      padding: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
      backgroundColor: colors.panel,
    },
    newNb: {
      flex: 1,
      height: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: space.xs,
      borderRadius: radius.md,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.borderControl,
    },
    newNbText: { color: colors.ink2, fontSize: type.body },
    privToggle: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.borderControl,
    },
    privToggleOn: { backgroundColor: colors.accentTint, borderColor: colors.accentTintBorder },
    rowMore: { width: 36, alignItems: "center", justifyContent: "center" },
    cap: { color: colors.ink4, fontSize: type.label, textAlign: "center", marginTop: space.lg, marginBottom: space.md },
    tagRow: { flexGrow: 0, marginBottom: space.sm },
    tagRowContent: { paddingHorizontal: space.lg, gap: space.xs, alignItems: "center" },
    tagOff: { opacity: 0.6 },
    tagAction: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.sm, paddingVertical: 4 },
    tagActionText: { color: colors.ink4, fontSize: type.label, fontWeight: "600" },
  });
