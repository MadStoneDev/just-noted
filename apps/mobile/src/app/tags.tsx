// Manage tags (accounts): list with how many notes carry each, create (name +
// colour), rename, recolour, delete. Written straight to Supabase under RLS
// (needs a connection), the same tags the web shows.
import { TAG_COLORS, type Tag } from "@justnoted/core";
import { IconPalette, IconPencil, IconPlus, IconTrash } from "@/components/icons";
import { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { Swatches } from "@/components/swatches";
import { TagChip } from "@/components/tag-picker";
import { TextPrompt } from "@/components/text-prompt";
import { nextTagColour, tagErrorText } from "@/lib/notebook-rules";
import { TAG_NAME_MAX, validateTagName } from "@/lib/notes";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";

export default function Tags() {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [name, setName] = useState("");
  const [colour, setColour] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<Tag | null>(null);
  const [recolouring, setRecolouring] = useState<Tag | null>(null);

  const counts = useMemo(() => {
    const live = new Set(notes.notes.filter((n) => n.source === "supabase").map((n) => n.id));
    const c: Record<string, number> = {};
    for (const [noteId, ids] of Object.entries(notes.noteTags)) {
      if (!live.has(noteId)) continue;
      for (const id of ids) c[id] = (c[id] ?? 0) + 1;
    }
    return c;
  }, [notes.notes, notes.noteTags]);

  if (!notes.signedIn) return <Text style={s.msg}>Sign in to use tags.</Text>;

  const newColour = colour ?? nextTagColour(notes.tags);

  const run = async (title: string, fn: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.ok) showAlert(title, tagErrorText(r.error));
    return r.ok;
  };

  const create = async () => {
    const n = name.trim();
    const bad = validateTagName(n);
    if (bad) {
      showAlert("Tag name", bad);
      return;
    }
    if (await run("Couldn't make the tag", () => notes.createTag(n, newColour))) {
      setName("");
      setColour(null);
    }
  };

  const remove = (t: Tag) => {
    const n = counts[t.id] ?? 0;
    showAlert(`Delete “${t.name}”?`, n ? `It comes off ${n === 1 ? "1 note" : `${n} notes`}. The notes stay.` : "No notes carry it.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void run("Couldn't delete the tag", () => notes.deleteTag(t.id)) },
    ]);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={100}>
      <FlatList
        style={s.list}
        data={notes.tags}
        keyExtractor={(t) => t.id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={s.create}>
            <View style={s.createRow}>
              <View style={[s.bigDot, { backgroundColor: newColour }]} />
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="New tag"
                placeholderTextColor={theme.colors.ink4}
                maxLength={TAG_NAME_MAX}
                autoCapitalize="none"
                returnKeyType="done"
                onSubmitEditing={() => void create()}
                style={s.input}
                accessibilityLabel="New tag name"
              />
              <Pressable
                onPress={() => void create()}
                disabled={!name.trim() || busy}
                style={[s.addBtn, (!name.trim() || busy) && s.disabled]}
                accessibilityRole="button"
                accessibilityLabel="Add tag"
              >
                {busy ? <ActivityIndicator size="small" color={theme.colors.accentOnFill} /> : <IconPlus size={20} color={theme.colors.accentOnFill} strokeWidth={2} />}
              </Pressable>
            </View>
            {name.trim() ? (
              <Swatches values={TAG_COLORS} value={newColour as (typeof TAG_COLORS)[number]} onChange={setColour} colourOf={(c) => c} />
            ) : null}
          </View>
        }
        ListEmptyComponent={<Text style={s.msg}>No tags yet. Tags let you filter the notes list; add them to a note from its … menu.</Text>}
        renderItem={({ item }) => (
          <View style={s.row}>
            <TagChip tag={item} size="md" />
            <Text style={s.count}>{counts[item.id] ? `${counts[item.id]} ${counts[item.id] === 1 ? "note" : "notes"}` : ""}</Text>
            <Pressable onPress={() => setRenaming(item)} hitSlop={6} style={s.iconBtn} accessibilityRole="button" accessibilityLabel={`Rename ${item.name}`}>
              <IconPencil size={20} color={theme.colors.ink3} />
            </Pressable>
            <Pressable onPress={() => setRecolouring(item)} hitSlop={6} style={s.iconBtn} accessibilityRole="button" accessibilityLabel={`Colour of ${item.name}`}>
              <IconPalette size={20} color={theme.colors.ink3} />
            </Pressable>
            <Pressable onPress={() => remove(item)} hitSlop={6} style={s.iconBtn} accessibilityRole="button" accessibilityLabel={`Delete ${item.name}`}>
              <IconTrash size={20} color={theme.colors.dangerStrong} />
            </Pressable>
          </View>
        )}
      />
      <TextPrompt
        title={renaming ? "Rename tag" : null}
        initial={renaming?.name ?? ""}
        okLabel="Save"
        autoCapitalize="none"
        maxLength={TAG_NAME_MAX}
        onDone={(n) => {
          const t = renaming;
          setRenaming(null);
          if (t && n) void run("Couldn't rename the tag", () => notes.updateTag(t.id, { name: n }));
        }}
      />
      <BottomSheet visible={!!recolouring} onClose={() => setRecolouring(null)} accessibilityLabel="Tag colour">
        <Text style={s.sheetTitle}>{recolouring ? `Colour of “${recolouring.name}”` : ""}</Text>
        <Swatches
          values={TAG_COLORS}
          value={(recolouring?.color ?? null) as (typeof TAG_COLORS)[number] | null}
          colourOf={(c) => c}
          onChange={(c) => {
            const t = recolouring;
            setRecolouring(null);
            if (t && c !== t.color) void run("Couldn't change the colour", () => notes.updateTag(t.id, { color: c }));
          }}
        />
      </BottomSheet>
    </KeyboardAvoidingView>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    list: { flex: 1, backgroundColor: colors.canvas },
    msg: { color: colors.ink4, fontSize: type.meta, textAlign: "center", marginTop: space.xxl, marginHorizontal: space.xl, lineHeight: 19 },
    create: { padding: space.lg, gap: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    createRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
    bigDot: { width: 16, height: 16, borderRadius: 8 },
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
    addBtn: { width: 44, height: 40, borderRadius: radius.md, backgroundColor: colors.accentFill, alignItems: "center", justifyContent: "center" },
    disabled: { opacity: 0.45 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    count: { flex: 1, color: colors.ink4, fontSize: type.label, marginLeft: space.sm },
    iconBtn: { padding: space.sm },
    sheetTitle: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.md },
  });
