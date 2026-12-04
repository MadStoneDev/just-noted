// The note header's "…" menu (PLAN.md (d)): a bottom sheet with
//   Version history · Move to notebook · Tags · Pin / Unpin
//   View Markdown source · Note info · Export (Markdown / text, share sheet)
//   Move to my account (a local note, signed in) · Delete / Move to Trash
//   Share… (account notes, milestone e: people by email, roles, remove)
//   Export as PDF · Print (milestone e: the editor's rendering, expo-print)
import type { CombinedNote } from "@justnoted/core";
import * as Clipboard from "expo-clipboard";
import * as haptics from "@/lib/haptics";
import { router } from "expo-router";
import { useState, type ComponentType } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import {
  IconCloudUpload,
  IconDownload,
  IconFileText,
  IconFolderSymlink,
  IconHistory,
  IconInfoCircle,
  IconMarkdown,
  IconPin,
  IconPrinter,
  IconShare,
  IconTag,
  IconTrash,
  IconChecks,
} from "@/components/icons";
import { BottomSheet } from "@/components/bottom-sheet";
import { MoveToNotebookSheet } from "@/components/move-to-notebook";
import { TagPickerSheet } from "@/components/tag-picker";
import { ShareSheet } from "@/components/share-sheet";
import { exportNote, noteInfo, type ExportFormat } from "@/lib/note-info";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";
import { printNote, shareNotePdf } from "@/lib/print";

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
type Sheet = null | "menu" | "info" | "source" | "export" | "move" | "tags" | "share";

export function NoteMenu({
  note,
  visible,
  onClose,
  onSelect,
}: {
  note: CombinedNote;
  visible: boolean;
  onClose: () => void;
  /** The Notes panel: "Select" starts selecting several notes, beginning with this one. */
  onSelect?: () => void;
}) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [sub, setSub] = useState<Sheet>(null);
  const account = note.source === "supabase";
  const sheet: Sheet = sub ?? (visible ? "menu" : null);
  const closeAll = () => {
    setSub(null);
    onClose();
  };
  // Open a second sheet once the menu has gone (two Modals at once misbehave on Android).
  const openSub = (next: Exclude<Sheet, null | "menu">) => {
    onClose();
    setTimeout(() => setSub(next), 250);
  };

  const Item = ({ icon: I, label, onPress, danger, hint }: { icon: Icon; label: string; onPress: () => void; danger?: boolean; hint?: string }) => (
    <Pressable onPress={onPress} style={({ pressed }) => [s.item, pressed && s.pressed]} accessibilityRole="button" accessibilityHint={hint}>
      <I size={20} strokeWidth={1.8} color={danger ? theme.colors.dangerStrong : theme.colors.ink3} />
      <Text style={[s.itemText, danger && { color: theme.colors.dangerStrong }]}>{label}</Text>
    </Pressable>
  );

  const share = async (format: ExportFormat) => {
    const { title, message } = exportNote(note, format);
    closeAll();
    try {
      await Share.share({ title, message }, { dialogTitle: `Export "${title}"`, subject: title });
    } catch {}
  };

  const pdf = async () => {
    closeAll();
    const r = await shareNotePdf(note.id, note.title);
    if (!r.ok) showAlert("Couldn't make the PDF", r.error);
  };
  const print = async () => {
    closeAll();
    const r = await printNote(note.id, note.title);
    if (!r.ok) showAlert("Couldn't print", r.error);
  };

  const remove = () => {
    closeAll();
    showAlert(
      account ? "Move to Trash?" : "Delete this note?",
      account ? "You can restore it from Trash." : "This note is only on this phone and has no Trash: this can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: account ? "Move to Trash" : "Delete", style: "destructive", onPress: () => notes.remove(note) },
      ],
    );
  };

  const info = noteInfo(note);
  const notebook = note.notebookId ? notes.notebooks.find((nb) => nb.id === note.notebookId) : null;

  return (
    <>
      <BottomSheet visible={sheet === "menu"} onClose={closeAll} accessibilityLabel="Note actions">
        <Text style={s.sheetTitle} numberOfLines={1}>
          {note.title || "Untitled"}
        </Text>
        <ScrollView>
          {onSelect ? <Item icon={IconChecks} label="Select" hint="Select several notes to move, tag, pin or delete them together" onPress={() => (closeAll(), onSelect())} /> : null}
          {account && notes.signedIn ? <Item icon={IconShare} label="Share…" onPress={() => openSub("share")} /> : null}
          {account ? (
            <Item icon={IconHistory} label="Version history" onPress={() => (closeAll(), router.push({ pathname: "/history", params: { noteId: note.id } }))} />
          ) : null}
          {account ? <Item icon={IconFolderSymlink} label={notebook ? `Move to notebook (in ${notebook.name})` : "Move to notebook"} onPress={() => openSub("move")} /> : null}
          {account ? <Item icon={IconTag} label="Tags" onPress={() => openSub("tags")} /> : null}
          <Item
            icon={IconPin}
            label={note.isPinned ? "Unpin" : "Pin"}
            onPress={() => {
              haptics.tap();
              notes.setFields(note, { isPinned: !note.isPinned });
              closeAll();
            }}
          />
          <Item icon={IconMarkdown} label="View Markdown source" onPress={() => openSub("source")} />
          <Item icon={IconInfoCircle} label="Note info" onPress={() => openSub("info")} />
          <Item icon={IconDownload} label="Export" onPress={() => openSub("export")} />
          <Item icon={IconFileText} label="Export as PDF" onPress={() => void pdf()} />
          <Item icon={IconPrinter} label="Print" onPress={() => void print()} />
          {notes.signedIn && note.source === "redis" ? (
            <Item icon={IconCloudUpload} label="Move to my account" onPress={() => (closeAll(), notes.moveLocalToAccount([note.id]))} />
          ) : null}
          <Item icon={IconTrash} label={account ? "Move to Trash" : "Delete"} onPress={remove} danger />
        </ScrollView>
      </BottomSheet>

      <BottomSheet visible={sheet === "info"} onClose={closeAll} accessibilityLabel="Note info">
        <Text style={s.sheetTitle}>Note info</Text>
        {[
          ["Words", info.words.toLocaleString()],
          ["Characters", info.characters.toLocaleString()],
          ["Characters (no spaces)", info.charactersNoSpaces.toLocaleString()],
          ["Created", info.created],
          ["Edited", info.edited],
          ["Notebook", account ? notebook?.name ?? "Loose notes" : "—"],
          ["Saved", account ? "In your account" : "On this phone only"],
        ].map(([k, v]) => (
          <View key={k} style={s.infoRow}>
            <Text style={s.infoKey}>{k}</Text>
            <Text style={s.infoVal}>{v}</Text>
          </View>
        ))}
      </BottomSheet>

      <BottomSheet visible={sheet === "source"} onClose={closeAll} accessibilityLabel="Markdown source" maxHeight="90%">
        <View style={s.sourceHead}>
          <Text style={s.sheetTitle}>Markdown source</Text>
          <Pressable
            onPress={() => {
              void Clipboard.setStringAsync(note.content ?? "").then(() => haptics.select());
            }}
            accessibilityRole="button"
            hitSlop={8}
          >
            <Text style={s.link}>Copy</Text>
          </Pressable>
        </View>
        <ScrollView style={s.source}>
          <Text style={s.mono} selectable>
            {note.content || "(empty)"}
          </Text>
        </ScrollView>
      </BottomSheet>

      <BottomSheet visible={sheet === "export"} onClose={closeAll} accessibilityLabel="Export">
        <Text style={s.sheetTitle}>Export</Text>
        <Item icon={IconMarkdown} label="Markdown" hint="Opens the share sheet" onPress={() => void share("markdown")} />
        <Item icon={IconFileText} label="Plain text" hint="Opens the share sheet" onPress={() => void share("text")} />
      </BottomSheet>

      {account ? <MoveToNotebookSheet note={note} visible={sheet === "move"} onClose={closeAll} /> : null}
      {account ? <TagPickerSheet note={note} visible={sheet === "tags"} onClose={closeAll} /> : null}
      {account ? <ShareSheet note={note} visible={sheet === "share"} onClose={closeAll} /> : null}
    </>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    sheetTitle: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.sm },
    item: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.sm },
    itemText: { color: colors.ink, fontSize: type.body },
    pressed: { backgroundColor: colors.raisedSoft },
    infoRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    infoKey: { color: colors.ink3, fontSize: type.body },
    infoVal: { color: colors.ink, fontSize: type.body, flexShrink: 1, textAlign: "right", marginLeft: space.md },
    sourceHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    link: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    source: { backgroundColor: colors.canvas, borderRadius: radius.md, padding: space.md, marginBottom: space.sm },
    mono: { color: colors.ink2, fontSize: type.meta, fontFamily: "monospace", lineHeight: 19 },
  });
