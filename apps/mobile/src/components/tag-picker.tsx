// Tags on a note: a sheet listing the account's tags with ticks (tap to add or
// remove), and "New tag…" (made and put on the note at once). Also the small
// coloured chip used on note rows and in the tag filter. Tags are written
// straight to Supabase under RLS (notes-provider): they need a connection.
import type { CombinedNote, Tag } from "@justnoted/core";
import { IconCheck, IconPlus } from "@/components/icons";
import * as haptics from "@/lib/haptics";
import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { nextTagColour, tagErrorText, tint } from "@/lib/notebook-rules";
import { TAG_NAME_MAX, validateTagName } from "@/lib/notes";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";

/** A tag as a small coloured chip (note rows, filters). */
export function TagChip({ tag, active, size = "sm" }: { tag: Pick<Tag, "name" | "color">; active?: boolean; size?: "sm" | "md" }) {
  const md = size === "md";
  return (
    <View
      style={[
        chip.base,
        md && chip.md,
        { backgroundColor: tint(tag.color, active ? "40" : "22"), borderColor: active ? tag.color : "transparent" },
      ]}
    >
      <Text style={[chip.text, md && chip.textMd, { color: tag.color }]} numberOfLines={1}>
        {tag.name}
      </Text>
    </View>
  );
}

const chip = StyleSheet.create({
  base: { borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, borderWidth: 1, maxWidth: 140 },
  md: { paddingHorizontal: 10, paddingVertical: 4 },
  text: { fontSize: 12, fontWeight: "600" },
  textMd: { fontSize: 13 },
});

export function TagPickerSheet({ note, visible, onClose }: { note: CombinedNote | null; visible: boolean; onClose: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setAdding(false);
      setName("");
    }
  }, [visible]);

  const onNote = note ? new Set(notes.noteTags[note.id] ?? []) : new Set<string>();
  const canTag = !!note && note.source === "supabase" && notes.signedIn;

  const toggle = async (tag: Tag) => {
    if (!note || busy) return;
    haptics.select();
    setBusy(tag.id);
    const r = await notes.setNoteTag(note, tag.id, !onNote.has(tag.id));
    setBusy(null);
    if (!r.ok) showAlert("Couldn't change the note's tags", r.error);
  };

  const create = async () => {
    if (!note || busy) return;
    const n = name.trim();
    const bad = validateTagName(n);
    if (bad) {
      showAlert("Tag name", bad);
      return;
    }
    // The whole vocabulary: a name already used for shared notes is reused, not duplicated.
    const existing = notes.allTags.find((t) => t.name.toLowerCase() === n.toLowerCase());
    if (existing) {
      setAdding(false);
      setName("");
      if (!onNote.has(existing.id)) await toggle(existing);
      return;
    }
    setBusy("new");
    const r = await notes.createTag(n, nextTagColour(notes.allTags));
    if (!r.ok) {
      setBusy(null);
      showAlert("Couldn't make the tag", tagErrorText(r.error));
      return;
    }
    if (r.id) {
      const t = await notes.setNoteTag(note, r.id, true);
      if (!t.ok) showAlert("Couldn't tag the note", t.error);
    }
    setBusy(null);
    setAdding(false);
    setName("");
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Tags">
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={s.head}>
          <Text style={s.title} accessibilityRole="header">
            Tags
          </Text>
          {busy ? <ActivityIndicator size="small" color={theme.colors.accentText} /> : null}
        </View>
        {!canTag ? (
          <Text style={s.empty}>
            {notes.signedIn ? "Tags are for notes in your account. Move this note to your account to tag it." : "Sign in to use tags."}
          </Text>
        ) : (
          <>
            <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
              {notes.tags.length === 0 && !adding ? <Text style={s.empty}>No tags yet.</Text> : null}
              {notes.tags.map((t) => {
                const on = onNote.has(t.id);
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => void toggle(t)}
                    style={({ pressed }) => [s.row, pressed && s.pressed]}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on, busy: busy === t.id }}
                    accessibilityLabel={t.name}
                  >
                    <View style={[s.dot, { backgroundColor: t.color }]} />
                    <Text style={s.rowText} numberOfLines={1}>
                      {t.name}
                    </Text>
                    {on ? <IconCheck size={18} color={theme.colors.accentText} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
            {adding ? (
              <View style={s.addRow}>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  autoFocus
                  placeholder="Tag name"
                  placeholderTextColor={theme.colors.ink4}
                  maxLength={TAG_NAME_MAX}
                  autoCapitalize="none"
                  returnKeyType="done"
                  onSubmitEditing={() => void create()}
                  style={s.input}
                  accessibilityLabel="New tag name"
                />
                <Pressable onPress={() => void create()} disabled={!name.trim() || !!busy} style={[s.addBtn, (!name.trim() || !!busy) && s.disabled]} accessibilityRole="button">
                  <Text style={s.addBtnText}>Add</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setAdding(true)} style={({ pressed }) => [s.row, pressed && s.pressed]} accessibilityRole="button">
                <IconPlus size={18} color={theme.colors.accentText} />
                <Text style={[s.rowText, { color: theme.colors.accentText }]}>New tag…</Text>
              </Pressable>
            )}
          </>
        )}
      </KeyboardAvoidingView>
    </BottomSheet>
  );
}

const styles = ({ colors, space, radius, type }: Theme) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", marginBottom: space.sm },
    title: { flex: 1, color: colors.ink, fontSize: type.title, fontWeight: "600" },
    empty: { color: colors.ink4, fontSize: type.meta, paddingVertical: space.md, lineHeight: 19 },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.sm },
    pressed: { backgroundColor: colors.raisedSoft },
    rowText: { flex: 1, color: colors.ink, fontSize: type.body },
    dot: { width: 12, height: 12, borderRadius: 6 },
    addRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.sm },
    input: {
      flex: 1,
      borderWidth: 1,
      borderColor: colors.borderControl,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      color: colors.ink,
      fontSize: type.body,
    },
    addBtn: { backgroundColor: colors.accentFill, paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.md },
    addBtnText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
    disabled: { opacity: 0.45 },
  });
