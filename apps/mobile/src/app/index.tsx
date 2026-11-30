import type { CombinedNote } from "@justnoted/core";
import { getPlainTextPreview } from "@justnoted/core";
import { router, Stack } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useAuth } from "@/lib/auth";
import { clearLoadedNotes, fetchNotes } from "@/lib/notes";
import { useTheme, type Theme } from "@/theme";

export default function NotesList() {
  const { session, signOut } = useAuth();
  const theme = useTheme();
  const s = styles(theme);
  const userId = session?.user.id;

  const [notes, setNotes] = useState<CombinedNote[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      setNotes(await fetchNotes(userId));
      setError(null);
    } catch {
      setError("Couldn't load your notes. Pull down to try again.");
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const confirmSignOut = () =>
    Alert.alert("Sign out?", session?.user.email ?? undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out",
        style: "destructive",
        onPress: async () => {
          clearLoadedNotes();
          await signOut();
        },
      },
    ]);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={confirmSignOut} hitSlop={8} accessibilityRole="button">
              <Text style={s.headerButton}>Sign out</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        style={s.list}
        contentInsetAdjustmentBehavior="automatic"
        data={notes ?? []}
        keyExtractor={(n) => n.id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.accentText} />
        }
        ItemSeparatorComponent={() => <View style={s.separator} />}
        ListHeaderComponent={error ? <Text style={s.error}>{error}</Text> : undefined}
        ListEmptyComponent={
          error ? undefined : notes === null ? (
            <View style={s.loading} accessibilityLabel="Loading notes">
              <ActivityIndicator color={theme.colors.accentText} />
              <Text style={s.loadingText}>Loading your notes…</Text>
            </View>
          ) : (
            <Text style={s.empty}>No notes yet.</Text>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push(`/note/${item.id}`)}
            style={({ pressed }) => [s.row, pressed && s.rowPressed]}
            accessibilityRole="button"
          >
            <View style={s.rowTop}>
              <Text style={s.title} numberOfLines={1}>
                {item.title || "Untitled"}
              </Text>
              {item.isPinned ? <Text style={s.pin}>Pinned</Text> : null}
            </View>
            <Text style={s.preview} numberOfLines={2}>
              {getPlainTextPreview(item.content, 160, item.contentFormat) || " "}
            </Text>
            <Text style={s.meta}>{new Date(item.updatedAt).toLocaleDateString()}</Text>
          </Pressable>
        )}
      />
    </>
  );
}

const styles = ({ colors, type, space }: Theme) =>
  StyleSheet.create({
    list: { flex: 1, backgroundColor: colors.canvas },
    headerButton: { color: colors.accentText, fontSize: type.body },
    row: { paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: colors.canvas },
    rowPressed: { backgroundColor: colors.accentTint },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.sm },
    title: { flex: 1, color: colors.ink, fontSize: type.title, fontWeight: "600" },
    pin: { color: colors.accentText, fontSize: type.label, fontWeight: "600" },
    preview: { color: colors.ink3, fontSize: type.meta + 1, marginTop: 2, lineHeight: 19 },
    meta: { color: colors.ink4, fontSize: type.label, marginTop: space.xs },
    separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginLeft: space.lg },
    error: { color: colors.dangerStrong, backgroundColor: colors.dangerTint, padding: space.md, fontSize: type.meta },
    loading: { alignItems: "center", marginTop: space.xxl, gap: space.sm },
    loadingText: { color: colors.ink4, fontSize: type.meta },
    empty: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, fontSize: type.body },
  });
