// A note shared with me: who shared it and what I can do (the bar's people
// icon). Everything about who has access is the owner's, so this only says.
import type { SharedNote } from "@justnoted/api-client";
import { StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { accessLabel } from "@/collab/shared-rules";
import { useTheme, type Theme } from "@/theme";

export function SharedDetailsSheet({ note, liveLine, visible, onClose }: { note: SharedNote; liveLine: string | null; visible: boolean; onClose: () => void }) {
  const theme = useTheme();
  const s = styles(theme);
  const by = note.authorUsername === "Anonymous" ? "someone" : `@${note.authorUsername}`;
  const rows: [string, string][] = [
    ["Shared by", by],
    ["Your access", accessLabel(note.canEdit)],
  ];
  if (liveLine) rows.push(["Status", liveLine]);
  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Share details">
      <Text style={s.title} accessibilityRole="header">
        Shared with you
      </Text>
      {rows.map(([k, v]) => (
        <View key={k} style={s.row}>
          <Text style={s.key}>{k}</Text>
          <Text style={s.val}>{v}</Text>
        </View>
      ))}
      <Text style={s.hint}>
        {note.editBlockedByOwnerPlan
          ? "Editing is paused: the owner's plan doesn't include editing together."
          : note.canEdit
            ? "You can edit this note with everyone it's shared with. Only the owner can change who has access."
            : "You can read this note. Only the owner can change who has access."}
      </Text>
    </BottomSheet>
  );
}

const styles = ({ colors, space, type }: Theme) =>
  StyleSheet.create({
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.sm },
    row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    key: { color: colors.ink3, fontSize: type.body },
    val: { color: colors.ink, fontSize: type.body, flexShrink: 1, textAlign: "right", marginLeft: space.md },
    hint: { color: colors.ink3, fontSize: type.meta, lineHeight: 19, marginTop: space.md, marginBottom: space.sm },
  });
