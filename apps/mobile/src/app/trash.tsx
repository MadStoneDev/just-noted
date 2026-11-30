// Trash (accounts): the server's trashed notes, restore or delete for good.
import { formatWhen, notePreview, type CombinedNote } from "@justnoted/core";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export default function Trash() {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [items, setItems] = useState<CombinedNote[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const r = await notes.trash();
    if (r) {
      setItems(r);
      setFailed(false);
    } else setFailed(true);
  }, [notes]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!notes.signedIn) return <Text style={s.msg}>Sign in to use Trash. Local notes are deleted straight away.</Text>;
  if (items === null && !failed) return <ActivityIndicator style={{ marginTop: 32 }} color={theme.colors.accentText} />;

  return (
    <FlatList
      style={s.list}
      data={items ?? []}
      keyExtractor={(n) => n.id}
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
      ListHeaderComponent={failed ? <Text style={s.error}>Couldn't load Trash. Pull down to try again.</Text> : undefined}
      ListEmptyComponent={failed ? undefined : <Text style={s.msg}>Trash is empty.</Text>}
      renderItem={({ item }) => (
        <View style={s.row}>
          <Text style={s.title} numberOfLines={1}>
            {item.title || "Untitled"}
          </Text>
          <Text style={s.preview} numberOfLines={2}>
            {notePreview(item.content, { format: item.contentFormat, maxLength: 140 }) || " "}
          </Text>
          <Text style={s.meta}>Deleted {item.deletedAt ? formatWhen(item.deletedAt) : ""}</Text>
          <View style={s.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                notes.restore(item);
                setItems((xs) => (xs ?? []).filter((x) => x.id !== item.id));
              }}
            >
              <Text style={s.restore}>Restore</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                Alert.alert("Delete for good?", "This can't be undone.", [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Delete",
                    style: "destructive",
                    onPress: () => {
                      notes.purge(item);
                      setItems((xs) => (xs ?? []).filter((x) => x.id !== item.id));
                    },
                  },
                ])
              }
            >
              <Text style={s.purge}>Delete for good</Text>
            </Pressable>
          </View>
        </View>
      )}
    />
  );
}

const styles = ({ colors, space, type }: Theme) =>
  StyleSheet.create({
    list: { flex: 1, backgroundColor: colors.canvas },
    row: { padding: space.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    preview: { color: colors.ink3, fontSize: type.meta, marginTop: 2 },
    meta: { color: colors.ink4, fontSize: type.label, marginTop: space.xs },
    actions: { flexDirection: "row", gap: space.xl, marginTop: space.sm },
    restore: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    purge: { color: colors.dangerStrong, fontSize: type.body },
    msg: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, marginHorizontal: space.xl, fontSize: type.body },
    error: { color: colors.dangerStrong, backgroundColor: colors.dangerTint, padding: space.md, fontSize: type.meta },
  });
