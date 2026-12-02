// Who's in the note (milestone e): the web's PresenceStack
// (src/components/presence-stack.tsx). Up to three overlapping avatars, then
// "+n"; idle people (no activity for 30 s) fade rather than vanish. Tap for
// the list, with each person's colour (their caret's) and "editing now" /
// "idle Nm".
import { useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { activityLabel, isIdle, type PresenceUser } from "@/collab/presence-rules";
import { useTheme, type Theme } from "@/theme";

function Avatar({ user, size }: { user: PresenceUser; size: number }) {
  const [failed, setFailed] = useState(false);
  if (user.avatarUrl && !failed) {
    return <Image source={{ uri: user.avatarUrl }} style={{ width: size, height: size, borderRadius: size / 2 }} onError={() => setFailed(true)} />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: user.color, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: "#04100f", fontSize: size * 0.46, fontWeight: "700" }}>{(user.handle[0] ?? "?").toUpperCase()}</Text>
    </View>
  );
}

export function PresenceStack({ users, max = 3 }: { users: PresenceUser[]; max?: number }) {
  const theme = useTheme();
  const s = styles(theme);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  if (users.length === 0) return null;
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  const label = users.map((u) => `@${u.handle}${u.self ? " (you)" : ""}, ${activityLabel(u.lastActive, now)}`).join("; ");

  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={s.stack} hitSlop={6} accessibilityRole="button" accessibilityLabel={`In this note: ${label}`}>
        {shown.map((u, i) => (
          <View
            key={u.userId}
            style={[s.ring, { marginLeft: i === 0 ? 0 : -8, zIndex: max - i, opacity: isIdle(u.lastActive, now) ? 0.45 : 1, borderColor: theme.colors.canvas }]}
          >
            <Avatar user={u} size={24} />
          </View>
        ))}
        {extra > 0 ? <Text style={s.extra}>+{extra}</Text> : null}
      </Pressable>
      <BottomSheet visible={open} onClose={() => setOpen(false)} accessibilityLabel="People in this note">
        <Text style={s.title} accessibilityRole="header">
          In this note
        </Text>
        {users.map((u) => (
          <View key={u.userId} style={s.row}>
            <Avatar user={u} size={32} />
            <View style={{ flex: 1 }}>
              <Text style={s.handle}>
                @{u.handle}
                {u.self ? " (you)" : ""}
              </Text>
              <Text style={s.meta}>{activityLabel(u.lastActive, now)}</Text>
            </View>
            <View style={[s.swatch, { backgroundColor: u.color }]} accessibilityLabel="Their caret colour" />
          </View>
        ))}
      </BottomSheet>
    </>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    stack: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.xs },
    ring: { borderRadius: 14, borderWidth: 2 },
    extra: { marginLeft: 4, color: colors.ink3, fontSize: type.label, fontWeight: "600" },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "700", marginBottom: space.md },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
    handle: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
    meta: { color: colors.ink4, fontSize: type.meta },
    swatch: { width: 14, height: 14, borderRadius: radius.sm },
  });
