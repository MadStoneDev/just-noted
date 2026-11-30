// The drawer's side panels (stage 1): Notes, Notebooks, Shared.
import { filterAndSortNotes, formatWhen, getPlainTextPreview, type CombinedNote } from "@justnoted/core";
import { IconAlertTriangle, IconCloudUpload, IconPin, IconPlus, IconSearch, IconTrash, IconX } from "@/components/icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { DEFAULT_LIST } from "@/lib/notes";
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
  notebookId: string | null;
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
  const notebookName = notebookId ? notes.notebooks.find((nb) => nb.id === notebookId)?.name ?? "Notebook" : null;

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
                ) : state === "pending" ? (
                  <IconCloudUpload size={14} color={theme.colors.ink5} accessibilityLabel="Not synced yet" />
                ) : null}
              </View>
              <Text style={s.preview} numberOfLines={2}>
                {getPlainTextPreview(item.content, 160, item.contentFormat) || " "}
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

export function NotebooksPanel({ onPick }: { onPick: (notebookId: string) => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const visible = notes.notebooks.filter((nb) => !nb.isHidden).sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
  return (
    <View style={s.panel}>
      <View style={s.head}>
        <Text style={s.heading} accessibilityRole="header">
          Notebooks
        </Text>
      </View>
      <FlatList
        data={visible}
        keyExtractor={(nb) => nb.id}
        ListEmptyComponent={
          <Text style={s.empty}>
            {notes.signedIn ? "No notebooks yet. Create them on the website for now; notebooks come to the app in a later build." : "Sign in to use notebooks."}
          </Text>
        }
        renderItem={({ item }) => {
          const count = notes.notes.filter((n) => n.notebookId === item.id).length;
          return (
            <Pressable onPress={() => onPick(item.id)} style={({ pressed }) => [s.row, pressed && s.rowPressed]} accessibilityRole="button">
              <Text style={s.title} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={s.meta}>
                {count} {count === 1 ? "note" : "notes"}
              </Text>
            </Pressable>
          );
        }}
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
  });
