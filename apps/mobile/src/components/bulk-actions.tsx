// The Notes panel's selection mode: the bar under the list (Move, Tag, Pin,
// Delete) and its Move and Tag sheets. Move and Pin are queued like any edit
// (offline is fine); tags need a connection; Delete asks first. Rules:
// lib/bulk-select.ts.
import {
  isPrivateNotebook,
  notebookDotColour,
  SHOW_PRIVATE_NOTEBOOKS_KEY,
  type CombinedNote,
  type Tag,
} from "@justnoted/core";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { showAlert } from "@/components/dialog";
import { IconCheck, IconFileOff, IconLock, IconMinus, IconNotebook, IconPin, IconPinnedOff, IconTag, IconTrash } from "@/components/icons";
import { Row } from "@/components/notebook-sheets";
import { accountOnly, deleteConfirm, notesWord, pinAction, skippedText, tagState } from "@/lib/bulk-select";
import * as haptics from "@/lib/haptics";
import { moveTree } from "@/lib/notebook-rules";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export function BulkBar({ selected, onDone }: { selected: CombinedNote[]; onDone: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [sheet, setSheet] = useState<"move" | "tag" | null>(null);
  const none = selected.length === 0;
  const pin = pinAction(selected);

  const doPin = () => {
    haptics.tap();
    for (const n of selected) if (n.isPinned !== pin.pin) notes.setFields(n, { isPinned: pin.pin });
    onDone();
  };
  const doDelete = () => {
    const c = deleteConfirm(selected);
    showAlert(c.title, c.message, [
      { text: "Cancel", style: "cancel" },
      {
        text: c.confirm,
        style: "destructive",
        onPress: () => {
          for (const n of selected) notes.remove(n);
          onDone();
        },
      },
    ]);
  };

  const Btn = ({ icon, label, onPress, danger, testID }: { icon: React.ReactNode; label: string; onPress: () => void; danger?: boolean; testID: string }) => (
    <Pressable
      onPress={onPress}
      disabled={none}
      style={({ pressed }) => [s.btn, pressed && s.pressed, none && s.disabled]}
      accessibilityRole="button"
      accessibilityState={{ disabled: none }}
      accessibilityLabel={`${label} ${notesWord(selected.length)}`}
      testID={testID}
    >
      {icon}
      <Text style={[s.btnText, danger && { color: theme.colors.dangerStrong }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={s.bar}>
      <Btn icon={<IconNotebook size={20} color={theme.colors.ink2} />} label="Move" onPress={() => setSheet("move")} testID="bulk-move" />
      <Btn icon={<IconTag size={20} color={theme.colors.ink2} />} label="Tag" onPress={() => setSheet("tag")} testID="bulk-tag" />
      <Btn
        icon={pin.pin ? <IconPin size={20} color={theme.colors.ink2} /> : <IconPinnedOff size={20} color={theme.colors.ink2} />}
        label={pin.label}
        onPress={doPin}
        testID="bulk-pin"
      />
      <Btn icon={<IconTrash size={20} color={theme.colors.dangerStrong} />} label="Delete" onPress={doDelete} danger testID="bulk-delete" />
      <BulkMoveSheet visible={sheet === "move"} selected={selected} onClose={() => setSheet(null)} onDone={onDone} />
      <BulkTagSheet visible={sheet === "tag"} selected={selected} onClose={() => setSheet(null)} />
    </View>
  );
}

function BulkMoveSheet({ visible, selected, onClose, onDone }: { visible: boolean; selected: CombinedNote[]; onClose: () => void; onDone: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const showPrivate = notes.getPref(SHOW_PRIVATE_NOTEBOOKS_KEY) !== "0";
  const tree = useMemo(() => moveTree(notes.notebooks, { showPrivate, current: null }), [notes.notebooks, showPrivate]);
  const { eligible, skipped } = accountOnly(selected);

  const pick = (id: string | null) => {
    haptics.select();
    for (const n of eligible) if ((n.notebookId ?? null) !== id) notes.moveNote(n, id);
    onClose();
    const note = skippedText(skipped, "moved");
    if (note) showAlert("Some notes weren't moved", note);
    onDone();
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Move notes to a notebook">
      <Text style={s.title} accessibilityRole="header">
        Move {notesWord(eligible.length)}
      </Text>
      {!notes.signedIn || eligible.length === 0 ? (
        <Text style={s.empty}>{notes.signedIn ? "Notebooks are for notes in your account. Move these notes to your account first." : "Sign in to use notebooks."}</Text>
      ) : (
        <ScrollView style={{ maxHeight: 460 }}>
          <Row icon={<IconFileOff size={18} color={theme.colors.ink4} />} label="Loose notes (no notebook)" onPress={() => pick(null)} />
          <View style={s.sep} />
          {tree.length === 0 ? <Text style={s.empty}>No notebooks yet.</Text> : null}
          {tree.map((n) => (
            <View key={n.notebook.id}>
              <Row
                dot={notebookDotColour(n.notebook) ?? theme.colors.accentFill}
                label={n.notebook.name}
                trailing={isPrivateNotebook(n.notebook) ? <IconLock size={14} color={theme.colors.ink4} /> : null}
                onPress={() => pick(n.notebook.id)}
              />
              {n.sections.map((c) => (
                <View key={c.notebook.id} style={{ paddingLeft: theme.space.xl }}>
                  <Row
                    dot={notebookDotColour(c.notebook) ?? theme.colors.accentFill}
                    label={c.notebook.name}
                    trailing={isPrivateNotebook(c.notebook) ? <IconLock size={14} color={theme.colors.ink4} /> : null}
                    onPress={() => pick(c.notebook.id)}
                  />
                </View>
              ))}
            </View>
          ))}
        </ScrollView>
      )}
    </BottomSheet>
  );
}

function BulkTagSheet({ visible, selected, onClose }: { visible: boolean; selected: CombinedNote[]; onClose: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [busy, setBusy] = useState<string | null>(null);
  const { eligible, skipped } = accountOnly(selected);
  const ids = eligible.map((n) => n.id);

  // A tag on all of them comes off all of them; otherwise it goes on all of them.
  const toggle = async (t: Tag) => {
    if (busy) return;
    haptics.select();
    const on = tagState(ids, t.id, notes.noteTags) !== "all";
    setBusy(t.id);
    const r = await notes.setNotesTag(eligible, t.id, on);
    setBusy(null);
    if (!r.ok) showAlert("Couldn't change the tags", r.error);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Tag notes">
      <View style={s.head}>
        <Text style={[s.title, { flex: 1 }]} accessibilityRole="header">
          Tag {notesWord(eligible.length)}
        </Text>
        {busy ? <ActivityIndicator size="small" color={theme.colors.accentText} /> : null}
      </View>
      {skipped ? <Text style={s.hint}>{skippedText(skipped, "tagged")}</Text> : null}
      {!notes.signedIn || eligible.length === 0 ? (
        <Text style={s.empty}>{notes.signedIn ? "Tags are for notes in your account." : "Sign in to use tags."}</Text>
      ) : notes.tags.length === 0 ? (
        <Text style={s.empty}>No tags yet. Make one from a note's Tags, or in Tags in the menu.</Text>
      ) : (
        <ScrollView style={{ maxHeight: 400 }}>
          {notes.tags.map((t) => {
            const st = tagState(ids, t.id, notes.noteTags);
            return (
              <Pressable
                key={t.id}
                onPress={() => void toggle(t)}
                style={({ pressed }) => [s.tagRow, pressed && s.pressed]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: st === "all" ? true : st === "some" ? "mixed" : false, busy: busy === t.id }}
                accessibilityLabel={t.name}
              >
                <View style={[s.dot, { backgroundColor: t.color }]} />
                <Text style={s.tagText} numberOfLines={1}>
                  {t.name}
                </Text>
                {st === "all" ? <IconCheck size={18} color={theme.colors.accentText} /> : st === "some" ? <IconMinus size={18} color={theme.colors.ink3} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </BottomSheet>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
      backgroundColor: colors.panel,
      paddingVertical: space.xs,
    },
    btn: { flex: 1, alignItems: "center", paddingVertical: space.sm, gap: 2, borderRadius: radius.sm },
    btnText: { color: colors.ink2, fontSize: type.label, fontWeight: "600" },
    pressed: { backgroundColor: colors.raisedSoft },
    disabled: { opacity: 0.4 },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.sm },
    head: { flexDirection: "row", alignItems: "center", gap: space.sm },
    hint: { color: colors.ink4, fontSize: type.label, lineHeight: 17, marginBottom: space.sm },
    empty: { color: colors.ink4, fontSize: type.meta, paddingVertical: space.md, lineHeight: 19 },
    sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginVertical: space.xs },
    tagRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.sm },
    tagText: { flex: 1, color: colors.ink, fontSize: type.body },
    dot: { width: 10, height: 10, borderRadius: 5 },
  });
