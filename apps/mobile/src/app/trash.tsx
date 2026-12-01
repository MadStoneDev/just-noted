// Trash (accounts): the server's trashed notes, restore or delete for good.
// Retention as on the web: notes past the account's window are already
// hidden by the server; each row counts down the days it has left.
import { formatWhen, notePreview } from "@justnoted/core";
import type { TrashedNote } from "@justnoted/api-client";
import { trashCountdownLabel, trashCountdownTone, trashDaysLeft, trashSummary } from "@/lib/trash";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";

export default function Trash() {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [items, setItems] = useState<TrashedNote[] | null>(null);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const r = await notes.trash();
    if (r) {
      setItems(r.notes as TrashedNote[]);
      setRetentionDays(r.retentionDays || null);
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
      ListHeaderComponent={
        failed ? (
          <Text style={s.error}>Couldn't load Trash. Pull down to try again (it needs a connection).</Text>
        ) : retentionDays && (items?.length ?? 0) > 0 ? (
          <Text style={s.summary}>{trashSummary(items!.length, retentionDays)}</Text>
        ) : undefined
      }
      ListEmptyComponent={
        failed ? undefined : (
          <Text style={s.msg}>{retentionDays ? `Trash is empty. ${trashSummary(0, retentionDays)}` : "Trash is empty."}</Text>
        )
      }
      renderItem={({ item }) => (
        <View style={s.row}>
          <Text style={s.title} numberOfLines={1}>
            {item.title || "Untitled"}
          </Text>
          <Text style={s.preview} numberOfLines={2}>
            {notePreview(item.content, { format: item.contentFormat, maxLength: 140 }) || " "}
          </Text>
          <View style={s.metaRow}>
            <Text style={s.meta}>Deleted {item.deletedAt ? formatWhen(item.deletedAt) : ""}</Text>
            {item.recoverableUntil ? (() => {
              const left = trashDaysLeft(item.recoverableUntil);
              const tone = trashCountdownTone(left);
              const color = tone === "danger" ? theme.colors.dangerStrong : tone === "warn" ? theme.colors.warn : theme.colors.ink4;
              return <Text style={[s.meta, { color }]}>{trashCountdownLabel(left)}</Text>;
            })() : null}
          </View>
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
                showAlert("Delete for good?", "This can't be undone.", [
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
    metaRow: { flexDirection: "row", justifyContent: "space-between" },
    summary: { color: colors.ink4, fontSize: type.meta, paddingHorizontal: space.lg, paddingVertical: space.sm },
    actions: { flexDirection: "row", gap: space.xl, marginTop: space.sm },
    restore: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    purge: { color: colors.dangerStrong, fontSize: type.body },
    msg: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, marginHorizontal: space.xl, fontSize: type.body },
    error: { color: colors.dangerStrong, backgroundColor: colors.dangerTint, padding: space.md, fontSize: type.meta },
  });
