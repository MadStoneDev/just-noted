// The notifications inbox (milestone e): share invites, edits to notes shared
// with me, chat messages and mentions, in the web's wording. Tapping one
// opens the right note, as on the web: my own note in my editor, anything
// else by its share link. Push notifications are v1.1 (PLAN.md Q6).
import { formatWhen, notificationTarget, type NotificationView } from "@justnoted/core";
import { router, Stack } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { fetchNotifications, markRead, notificationsChanged } from "@/collab/notifications";
import { useSharedNotes } from "@/collab/shared-notes";
import { showAlert } from "@/components/dialog";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export default function Notifications() {
  const theme = useTheme();
  const s = styles(theme);
  const notes = useNotes();
  const shared = useSharedNotes();
  const accountId = notes.accountId;
  const [items, setItems] = useState<NotificationView[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const list = await fetchNotifications(accountId);
    setLoading(false);
    setFailed(list === null);
    if (list) setItems(list);
  }, [accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = async (n: NotificationView) => {
    if (!accountId) return;
    if (!n.isRead) {
      setItems((l) => l.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
      void markRead(accountId, n.id).then(notificationsChanged);
    }
    const target = notificationTarget(n, (id) => notes.getNote(id)?.source === "supabase");
    if (!target) {
      showAlert("Can't open this one", "The note it was about isn't available any more.");
      return;
    }
    if (target.kind === "own") {
      shared.close();
      notes.setActiveNoteId(target.noteId);
    } else {
      shared.open(target.shortcode);
    }
    router.dismissTo("/");
  };

  const unread = items.some((n) => !n.isRead);

  if (!accountId) {
    return (
      <View style={[s.fill, { padding: theme.space.xl }]}>
        <Text style={s.empty}>Sign in to see share invites and messages about your notes.</Text>
      </View>
    );
  }

  return (
    <View style={s.fill}>
      <Stack.Screen
        options={{
          headerRight: unread
            ? () => (
                <Pressable
                  onPress={() => {
                    setItems((l) => l.map((x) => ({ ...x, isRead: true })));
                    void markRead(accountId, null).then(notificationsChanged);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <Text style={s.headBtn}>Mark all read</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <FlatList
        data={items}
        keyExtractor={(n) => n.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={theme.colors.accentText} />}
        ListEmptyComponent={
          <Text style={s.empty}>{loading ? "Loading…" : failed ? "Notifications need a connection." : "Nothing new. Share invites and messages about your notes show up here."}</Text>
        }
        renderItem={({ item: n }) => (
          <Pressable
            onPress={() => void open(n)}
            style={({ pressed }) => [s.row, !n.isRead && s.unread, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityLabel={`${n.isRead ? "" : "Unread. "}${n.title}. ${n.body}`}
          >
            {!n.isRead ? <View style={s.dot} /> : <View style={s.dotSpace} />}
            <View style={{ flex: 1 }}>
              <Text style={s.title}>{n.title}</Text>
              <Text style={s.body}>{n.body}</Text>
              <Text style={s.when}>{formatWhen(Date.parse(n.createdAt))}</Text>
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = ({ colors, space, type }: Theme) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: colors.canvas },
    empty: { color: colors.ink3, fontSize: type.body, lineHeight: 23, textAlign: "center", marginTop: space.xxl, paddingHorizontal: space.xl },
    headBtn: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    row: { flexDirection: "row", gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    unread: { backgroundColor: colors.accentTint },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accentFill, marginTop: 7 },
    dotSpace: { width: 8 },
    title: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
    body: { color: colors.ink2, fontSize: type.body, marginTop: 2 },
    when: { color: colors.ink4, fontSize: type.meta, marginTop: 4 },
  });
