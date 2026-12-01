// Version history for the open note (account notes; PLAN.md (d)): the list
// (newest first, the plan's cap, as on the web), a preview, and Restore.
// Restoring goes through the editor (restore-bus.ts): the text is replaced
// as a user edit and saved like typing, never written behind its back.
import { formatWhen, noteToReadableText } from "@justnoted/core";
import type { NoteVersion } from "@justnoted/api-client";
import { router, useLocalSearchParams, Stack } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { requestRestore } from "@/editor/restore-bus";
import { versionSnippet } from "@/lib/note-info";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";

export default function History() {
  const { noteId } = useLocalSearchParams<{ noteId: string }>();
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const note = noteId ? notes.getNote(noteId) : null;
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [preview, setPreview] = useState<NoteVersion | null>(null);

  const load = useCallback(async () => {
    if (!note) return;
    const r = await notes.versions(note);
    if ("error" in r) setError(r.error);
    else {
      setVersions(r.versions);
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = (v: NoteVersion) => {
    if (!note) return;
    showAlert("Restore version", "This will replace your current note content with this version. Continue?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Restore",
        onPress: () => {
          // The current text stays in history: the restore is an edit like any other.
          if (v.title && v.title !== note.title) notes.setFields(note, { title: v.title });
          requestRestore({ noteId: note.id, content: v.content, contentFormat: v.contentFormat });
          router.back();
        },
      },
    ]);
  };

  if (!note) return <Text style={s.msg}>This note isn't available.</Text>;
  if (note.source !== "supabase") return <Text style={s.msg}>Version history is kept for notes in your account. Notes on this phone only have none.</Text>;

  if (preview) {
    return (
      <View style={s.fill}>
        <Stack.Screen options={{ title: formatWhen(preview.createdAt, { time: true }) }} />
        <ScrollView style={s.fill} contentContainerStyle={s.previewBody}>
          <Text style={s.previewTitle}>{preview.title || "Untitled"}</Text>
          <Text style={s.previewText} selectable>
            {noteToReadableText(preview.content, preview.contentFormat)}
          </Text>
        </ScrollView>
        <View style={s.bar}>
          <Pressable onPress={() => setPreview(null)} style={s.barBtn} accessibilityRole="button">
            <Text style={s.back}>Back to list</Text>
          </Pressable>
          <Pressable onPress={() => restore(preview)} style={[s.barBtn, s.primary]} accessibilityRole="button">
            <Text style={s.primaryText}>Restore this version</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (versions === null && !error) return <ActivityIndicator style={{ marginTop: 32 }} color={theme.colors.accentText} />;

  return (
    <FlatList
      style={s.fill}
      data={versions ?? []}
      keyExtractor={(v) => v.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor={theme.colors.accentText}
        />
      }
      ListHeaderComponent={error ? <Text style={s.error}>{error} Pull down to try again.</Text> : undefined}
      ListEmptyComponent={
        error ? undefined : (
          <View style={{ marginTop: 32 }}>
            <Text style={s.msg}>No versions yet</Text>
            <Text style={s.sub}>Versions are saved automatically as you edit.</Text>
          </View>
        )
      }
      renderItem={({ item }) => (
        <Pressable onPress={() => setPreview(item)} style={({ pressed }) => [s.row, pressed && s.pressed]} accessibilityRole="button" accessibilityHint="Preview this version">
          <Text style={s.title} numberOfLines={1}>
            {item.title || "Untitled"}
          </Text>
          <Text style={s.meta}>{formatWhen(item.createdAt, { time: true })}</Text>
          <Text style={s.snippet} numberOfLines={1}>
            {versionSnippet(item)}
          </Text>
        </Pressable>
      )}
    />
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: colors.canvas },
    row: { paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    pressed: { backgroundColor: colors.raisedSoft },
    title: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
    meta: { color: colors.ink4, fontSize: type.label, marginTop: 2 },
    snippet: { color: colors.ink3, fontSize: type.meta, marginTop: space.xs },
    msg: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, marginHorizontal: space.xl, fontSize: type.body },
    sub: { color: colors.ink5, textAlign: "center", marginTop: space.xs, fontSize: type.meta },
    error: { color: colors.dangerStrong, backgroundColor: colors.dangerTint, padding: space.md, fontSize: type.meta },
    previewBody: { padding: space.lg, gap: space.md },
    previewTitle: { color: colors.ink, fontSize: type.heading, fontWeight: "600" },
    previewText: { color: colors.ink2, fontSize: type.body, lineHeight: 24 },
    bar: { flexDirection: "row", gap: space.md, padding: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline, backgroundColor: colors.panel },
    barBtn: { flex: 1, paddingVertical: space.md, alignItems: "center", borderRadius: radius.md },
    back: { color: colors.ink2, fontSize: type.body },
    primary: { backgroundColor: colors.accentFill },
    primaryText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
