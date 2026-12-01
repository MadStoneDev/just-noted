// The drawer's side panels (stage 1): Notes, Notebooks, Shared.
import {
  buildNotebookTree,
  countNotesByNotebook,
  filterAndSortNotes,
  formatWhen,
  isPrivateNotebook,
  notebookDotColour,
  notePreview,
  notesCountLabel,
  SHOW_PRIVATE_NOTEBOOKS_KEY,
  type CombinedNote,
  type Notebook,
} from "@justnoted/core";
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronRight,
  IconCloudUpload,
  IconFileOff,
  IconLock,
  IconNote,
  IconPin,
  IconPlus,
  IconSearch,
  IconTrash,
  IconX,
} from "@/components/icons";
import { TextPrompt } from "@/components/text-prompt";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { DEFAULT_LIST, NOTEBOOK_NAME_MAX } from "@/lib/notes";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export function noteActions(notes: ReturnType<typeof useNotes>, note: CombinedNote, after?: () => void) {
  Alert.alert(note.title || "Untitled", undefined, [
    {
      text: note.isPinned ? "Unpin" : "Pin",
      onPress: () => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        notes.setFields(note, { isPinned: !note.isPinned });
      },
    },
    ...(notes.signedIn && note.source === "redis"
      ? [
          {
            text: "Move to my account",
            onPress: () => {
              notes.moveLocalToAccount([note.id]);
            },
          },
        ]
      : []),
    {
      text: note.source === "supabase" ? "Move to Trash" : "Delete",
      style: "destructive" as const,
      onPress: () =>
        Alert.alert(
          note.source === "supabase" ? "Move to Trash?" : "Delete this note?",
          note.source === "supabase" ? "You can restore it from Trash." : "This note is only on this phone and has no Trash: this can't be undone.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: note.source === "supabase" ? "Move to Trash" : "Delete",
              style: "destructive",
              onPress: () => {
                notes.remove(note);
                after?.();
              },
            },
          ],
        ),
    },
    { text: "Cancel", style: "cancel" },
  ]);
}

export function NotesPanel({
  notebookId,
  onClearNotebook,
  onOpen,
  onNewNote,
}: {
  notebookId: NotebookFilter;
  onClearNotebook: () => void;
  onOpen: (note: CombinedNote) => void;
  onNewNote: () => void;
}) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // Search and the notebook filter: the web's own rules (client-side, over the loaded notes).
  const list = useMemo(
    () =>
      query.trim() || notebookId
        ? filterAndSortNotes(notes.notes, notes.notebooks, {}, { ...DEFAULT_LIST, searchQuery: query, activeNotebookId: notebookId })
        : notes.notes,
    [notes.notes, notes.notebooks, query, notebookId],
  );
  const notebookName =
    notebookId === "loose" ? "Loose notes" : notebookId ? notes.notebooks.find((nb) => nb.id === notebookId)?.name ?? "Notebook" : null;

  return (
    <View style={s.panel}>
      <View style={s.head}>
        <Text style={s.heading} accessibilityRole="header">
          {notebookName ?? "Notes"}
        </Text>
        <Pressable onPress={onNewNote} accessibilityRole="button" accessibilityLabel="New note" hitSlop={8} style={s.headBtn}>
          <IconPlus size={22} color={theme.colors.accentText} strokeWidth={2} />
        </Pressable>
      </View>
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
      <View style={s.search}>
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
      <FlatList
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
            <Text style={s.empty}>{query ? "No notes match." : "No notes yet."}</Text>
          )
        }
        renderItem={({ item }) => {
          const active = item.id === notes.activeNoteId;
          const state = notes.syncState(item);
          return (
            <Pressable
              onPress={() => onOpen(item)}
              onLongPress={() => noteActions(notes, item)}
              style={({ pressed }) => [s.row, active && s.rowActive, pressed && s.rowPressed]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityHint="Long press for actions"
            >
              <View style={s.rowTop}>
                {item.isPinned ? <IconPin size={14} color={theme.colors.accentText} accessibilityLabel="Pinned" /> : null}
                <Text style={s.title} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
                {state === "problem" ? (
                  <IconAlertTriangle size={14} color={theme.colors.warn} accessibilityLabel="Sync problem" />
                ) : state === "waiting" ? (
                  <IconCloudUpload size={14} color={theme.colors.ink5} accessibilityLabel="Waiting to sync" />
                ) : null}
              </View>
              <Text style={s.preview} numberOfLines={2}>
                {notePreview(item.content, { format: item.contentFormat, maxLength: 160 }) || " "}
              </Text>
              <View style={s.metaRow}>
                <Text style={s.meta}>{formatWhen(item.updatedAt)}</Text>
                {notes.signedIn && item.source === "redis" ? <Text style={s.badge}>Local</Text> : null}
              </View>
            </Pressable>
          );
        }}
      />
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
 * web uses the same). At the bottom: + New Notebook, and a toggle that shows
 * or hides private notebooks, remembered on this phone. The tree itself is
 * core's buildNotebookTree, shared with the web.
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
  const [creating, setCreating] = useState(false);

  const counts = useMemo(() => countNotesByNotebook(notes.notes), [notes.notes]);
  const tree = useMemo(
    () => buildNotebookTree(notes.notebooks, counts.byNotebook, { showPrivate }),
    [notes.notebooks, counts, showPrivate],
  );
  // The open notebook's parent stays expanded, so the current section shows.
  const currentParent = current && current !== "loose" ? notes.notebooks.find((nb) => nb.id === current)?.parentId ?? null : null;
  const isOpen = (id: string) => expanded.has(id) || id === currentParent;

  const toggleExpanded = (id: string) => {
    void Haptics.selectionAsync().catch(() => {});
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      notes.setPref(EXPANDED_PREF, JSON.stringify([...next]));
      return next;
    });
  };
  const toggleShowPrivate = () => {
    void Haptics.selectionAsync().catch(() => {});
    const next = !showPrivate;
    setShowPrivate(next);
    notes.setPref(SHOW_PRIVATE_NOTEBOOKS_KEY, next ? "1" : "0");
  };
  const newNotebook = () => {
    if (!notes.signedIn) {
      Alert.alert("Notebooks need an account", "Sign in to make notebooks and file notes in them.", [
        { text: "Not now", style: "cancel" },
        { text: "Sign in", onPress: () => router.push("/sign-in") },
      ]);
      return;
    }
    setAsking(true);
  };
  const create = async (name: string | null) => {
    setAsking(false);
    if (!name) return;
    setCreating(true);
    const res = await notes.createNotebook(name);
    setCreating(false);
    if (!res.ok) Alert.alert("Couldn't create the notebook", `${res.error}\n\nCreating a notebook needs a connection.`);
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

  return (
    <View style={s.panel}>
      <View style={s.head}>
        <Text style={s.heading} accessibilityRole="header">
          Notebooks
        </Text>
        {creating ? <ActivityIndicator size="small" color={theme.colors.accentText} /> : null}
      </View>
      <FlatList
        data={items}
        keyExtractor={(it) => it.key}
        ListFooterComponent={
          notes.signedIn && notes.notebooks.length === 0 ? (
            <Text style={s.empty}>No notebooks yet. Make one with New Notebook below.</Text>
          ) : !notes.signedIn ? (
            <Text style={s.empty}>Sign in to use notebooks.</Text>
          ) : tree.length === 0 && hasPrivate && !showPrivate ? (
            <Text style={s.empty}>Your notebooks are private. Show them with the lock button below.</Text>
          ) : undefined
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
                style={({ pressed }) => [s.nbMain, pressed && s.rowPressed]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${nb.name}${priv ? ", private" : ""}, ${notesCountLabel(count)}`}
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
      <TextPrompt
        title={asking ? "New notebook" : null}
        placeholder="Name"
        okLabel="Create"
        maxLength={NOTEBOOK_NAME_MAX}
        onDone={(name) => void create(name)}
      />
    </View>
  );
}

export function SharedPanel() {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <View style={s.panel}>
      <View style={s.head}>
        <Text style={s.heading} accessibilityRole="header">
          Shared
        </Text>
      </View>
      <Text style={s.empty}>Notes shared with you, and live editing together, come to the app with milestone (e). Open them on the website for now.</Text>
    </View>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    panel: { flex: 1, backgroundColor: colors.panel },
    head: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm },
    heading: { flex: 1, color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    headBtn: { padding: space.xs },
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
    row: { paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    rowActive: { backgroundColor: colors.accentTint },
    rowPressed: { backgroundColor: colors.raisedSoft },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.xs },
    title: { flex: 1, color: colors.ink, fontSize: type.title - 1, fontWeight: "600" },
    nbTitle: { flexShrink: 1, color: colors.ink, fontSize: type.title - 1, fontWeight: "600" },
    preview: { color: colors.ink3, fontSize: type.meta, marginTop: 2, lineHeight: 18 },
    metaRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.xs },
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
    nbMain: { flex: 1, flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: space.md, paddingRight: space.lg },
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
  });
