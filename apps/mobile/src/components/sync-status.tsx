// The sheet the note header's sync dot opens (account notes only), and the
// one a live shared note's dot opens. States, wording and colours:
// sync/sync-status.ts (the web's); the dot itself: editor/note-header.ts.
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import * as haptics from "@/lib/haptics";
import type { CombinedNote } from "@justnoted/core";
import { IconAlertTriangle, IconCloudCheck, IconCloudUpload } from "@/components/icons";
import { BottomSheet } from "@/components/bottom-sheet";
import { useNotes } from "@/sync/notes-provider";
import type { NoteSyncView, SyncTone } from "@/sync/sync-status";
import { useTheme, type Theme } from "@/theme";

function toneColor(theme: Theme, tone: SyncTone): string {
  const c = theme.colors;
  return tone === "amber" ? c.warn : tone === "accent" ? c.accentText : c.ink4;
}

function StatusIcon({ view, size, color }: { view: NoteSyncView; size: number; color: string }) {
  switch (view.icon) {
    case "synced":
      return <IconCloudCheck size={size} color={color} strokeWidth={1.8} />;
    case "problem":
      return <IconAlertTriangle size={size} color={color} strokeWidth={1.8} />;
    default:
      return <IconCloudUpload size={size} color={color} strokeWidth={1.8} />;
  }
}

export function SyncSheet({ note, visible, onClose }: { note: CombinedNote; visible: boolean; onClose: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [syncing, setSyncing] = useState(false);
  const view = notes.noteSync(note);
  if (!view) return null; // local notes never show it
  const color = toneColor(theme, view.tone);

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Sync status">
      <View style={s.headRow}>
        <StatusIcon view={view} size={22} color={color} />
        <Text style={[s.title, { color }]}>{view.title}</Text>
      </View>
      <Text style={s.body}>{view.body}</Text>
      {view.canSyncNow ? (
        <Pressable
          disabled={syncing}
          onPress={async () => {
            setSyncing(true);
            haptics.select();
            try {
              await notes.retrySync();
            } finally {
              setSyncing(false);
            }
          }}
          style={({ pressed }) => [s.btn, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
        >
          {syncing ? <ActivityIndicator color={theme.colors.accentOnFill} /> : <Text style={s.btnText}>Sync now</Text>}
        </Pressable>
      ) : null}
    </BottomSheet>
  );
}

/** A live shared note's connection, in words (its dot's sheet). */
export function LiveStatusSheet({ status, visible, onClose }: { status: { title: string; body: string } | null; visible: boolean; onClose: () => void }) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <BottomSheet visible={visible && !!status} onClose={onClose} accessibilityLabel="Sync status">
      <Text style={[s.title, { color: theme.colors.ink, marginBottom: theme.space.sm }]}>{status?.title}</Text>
      <Text style={s.body}>{status?.body}</Text>
    </BottomSheet>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    headRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.sm },
    title: { fontSize: type.title, fontWeight: "600" },
    body: { color: colors.ink2, fontSize: type.body, lineHeight: 22, marginBottom: space.lg },
    btn: { backgroundColor: colors.accentFill, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center", marginBottom: space.sm },
    btnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
