// A note's status dot in the notes list (the web's sidebar dot, same
// meanings; rules in sync/sync-status.ts noteDot). Tapping it explains.
import type { CombinedNote } from "@justnoted/core";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { useNotes } from "@/sync/notes-provider";
import { DOT_CLOUD_GREEN, noteDot, type DotKind } from "@/sync/sync-status";
import { useTheme, type Theme } from "@/theme";

function dotColor(theme: Theme, kind: DotKind): string {
  const c = theme.colors;
  return kind === "cloud" ? DOT_CLOUD_GREEN : kind === "conflict" ? c.dangerStrong : kind === "pending" ? c.warn : c.ink6;
}

export function NoteStatusDot({ note }: { note: CombinedNote }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [open, setOpen] = useState(false);
  const dot = noteDot(note, notes.syncState(note), notes.online);
  const color = dotColor(theme, dot.kind);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`${dot.label}. Status`} style={s.hit}>
        <View style={[s.dot, { backgroundColor: color }]} />
      </Pressable>
      <BottomSheet visible={open} onClose={() => setOpen(false)} accessibilityLabel="Storage and status">
        <Text style={s.title}>Storage & status</Text>
        <View style={s.line}>
          <View style={[s.dot, s.dotBig, { backgroundColor: color }]} />
          <Text style={s.label}>{dot.label}</Text>
        </View>
        <Text style={s.body}>{dot.description}</Text>
        {dot.kind === "pending" && notes.online ? (
          <Pressable
            onPress={() => {
              void notes.retrySync();
              setOpen(false);
            }}
            style={s.btn}
            accessibilityRole="button"
          >
            <Text style={s.btnText}>Sync now</Text>
          </Pressable>
        ) : null}
      </BottomSheet>
    </>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    hit: { justifyContent: "center", alignItems: "center", width: 14, height: 14 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    dotBig: { width: 10, height: 10, borderRadius: 5 },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.md },
    line: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.xs },
    label: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
    body: { color: colors.ink2, fontSize: type.body, lineHeight: 22, marginBottom: space.lg },
    btn: { backgroundColor: colors.accentFill, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center", marginBottom: space.sm },
    btnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
