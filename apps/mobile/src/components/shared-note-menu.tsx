// A shared note's "…" menu (milestone e): my tags on it (they show in Shared
// only, as on the web), copy its link, export its text through the share
// sheet. Everything about who has access is the owner's.
import type { SharedNote } from "@justnoted/api-client";
import type { Tag } from "@justnoted/core";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { showAlert } from "@/components/dialog";
import { IconCheck, IconCopy, IconDownload, IconFileText, IconPrinter, IconTag } from "@/components/icons";
import { printNote, shareNotePdf } from "@/lib/print";
import { TagChip } from "@/components/tag-picker";
import { useSharedNotes } from "@/collab/shared-notes";
import { sharedNoteAsCombined } from "@/collab/shared-rules";
import { shareLink } from "@/collab/share-rules";
import * as haptics from "@/lib/haptics";
import { exportNote } from "@/lib/note-info";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export function SharedNoteMenu({ shortcode, note, visible, onClose }: { shortcode: string; note: SharedNote; visible: boolean; onClose: () => void }) {
  const notes = useNotes();
  const shared = useSharedNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const onIt = new Set(shared.tagIdsFor(shortcode));

  const toggle = async (t: Tag) => {
    if (busy) return;
    haptics.select();
    setBusy(t.id);
    const r = await shared.setTag(shortcode, t.id, !onIt.has(t.id));
    setBusy(null);
    if (!r.ok) showAlert("Couldn't change the note's tags", r.error);
  };

  const exportText = async (format: "markdown" | "text") => {
    onClose();
    const { title, message } = exportNote(sharedNoteAsCombined(note), format);
    try {
      await Share.share({ title, message }, { dialogTitle: `Export "${title}"`, subject: title });
    } catch {}
  };

  return (
    <>
      <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Shared note actions">
        <Text style={s.title} numberOfLines={1}>
          {note.title || "Untitled"}
        </Text>
        <Pressable onPress={() => (onClose(), setTimeout(() => setTagsOpen(true), 250))} style={s.item} accessibilityRole="button">
          <IconTag size={20} color={theme.colors.ink3} strokeWidth={1.8} />
          <Text style={s.itemText}>My tags</Text>
        </Pressable>
        <Pressable
          onPress={async () => {
            onClose();
            await Clipboard.setStringAsync(shareLink(shortcode));
            haptics.tap();
          }}
          style={s.item}
          accessibilityRole="button"
        >
          <IconCopy size={20} color={theme.colors.ink3} strokeWidth={1.8} />
          <Text style={s.itemText}>Copy link</Text>
        </Pressable>
        <Pressable onPress={() => exportText("markdown")} style={s.item} accessibilityRole="button">
          <IconDownload size={20} color={theme.colors.ink3} strokeWidth={1.8} />
          <Text style={s.itemText}>Export as Markdown</Text>
        </Pressable>
        <Pressable onPress={() => exportText("text")} style={s.item} accessibilityRole="button">
          <IconDownload size={20} color={theme.colors.ink3} strokeWidth={1.8} />
          <Text style={s.itemText}>Export as plain text</Text>
        </Pressable>
        <Pressable
          onPress={async () => {
            onClose();
            const r = await shareNotePdf(note.id, note.title);
            if (!r.ok) showAlert("Couldn't make the PDF", r.error);
          }}
          style={s.item}
          accessibilityRole="button"
        >
          <IconFileText size={20} color={theme.colors.ink3} strokeWidth={1.8} />
          <Text style={s.itemText}>Export as PDF</Text>
        </Pressable>
        <Pressable
          onPress={async () => {
            onClose();
            const r = await printNote(note.id, note.title);
            if (!r.ok) showAlert("Couldn't print", r.error);
          }}
          style={s.item}
          accessibilityRole="button"
        >
          <IconPrinter size={20} color={theme.colors.ink3} strokeWidth={1.8} />
          <Text style={s.itemText}>Print</Text>
        </Pressable>
      </BottomSheet>
      <BottomSheet visible={tagsOpen} onClose={() => setTagsOpen(false)} accessibilityLabel="My tags on this note">
        <View style={s.head}>
          <Text style={s.title}>My tags</Text>
          {busy ? <ActivityIndicator size="small" color={theme.colors.accentText} /> : null}
        </View>
        <Text style={s.hint}>Only you see these. They show in Shared, not in your notes.</Text>
        <ScrollView style={{ maxHeight: 360 }}>
          {notes.allTags.length === 0 ? <Text style={s.hint}>No tags yet. Make one in Tags (the rail).</Text> : null}
          {notes.allTags.map((t) => (
            <Pressable key={t.id} onPress={() => toggle(t)} style={s.item} accessibilityRole="checkbox" accessibilityState={{ checked: onIt.has(t.id) }}>
              <TagChip tag={t} active={onIt.has(t.id)} size="md" />
              <View style={{ flex: 1 }} />
              {onIt.has(t.id) ? <IconCheck size={18} color={theme.colors.accentText} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      </BottomSheet>
    </>
  );
}

const styles = ({ colors, space, type }: Theme) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "700", marginBottom: space.sm },
    hint: { color: colors.ink4, fontSize: type.meta, marginBottom: space.sm },
    item: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
    itemText: { color: colors.ink, fontSize: type.body },
  });
