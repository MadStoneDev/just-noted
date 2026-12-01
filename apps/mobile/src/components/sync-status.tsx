// The note header's sync icon (account notes only) and the sheet it opens.
// States, wording and colours: sync/sync-status.ts (the web's).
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

export function SyncStatusButton({ note }: { note: CombinedNote }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const view = notes.noteSync(note);
  if (!view) return null; // local notes never show it
  const color = toneColor(theme, view.tone);

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${view.label}. Sync status`}
        hitSlop={8}
        style={s.iconBtn}
        testID="sync-status"
      >
        <StatusIcon view={view} size={20} color={color} />
      </Pressable>
      <BottomSheet visible={open} onClose={() => setOpen(false)} accessibilityLabel="Sync status">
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
    </>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    iconBtn: { padding: space.sm },
    headRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.sm },
    title: { fontSize: type.title, fontWeight: "600" },
    body: { color: colors.ink2, fontSize: type.body, lineHeight: 22, marginBottom: space.lg },
    btn: { backgroundColor: colors.accentFill, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center", marginBottom: space.sm },
    btnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
