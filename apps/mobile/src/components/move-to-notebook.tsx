// Move a note to a notebook: "Loose notes (no notebook)", then the notebook
// tree (top level and sections; private ones only while shown, though the
// note's current notebook always shows). The current one is ticked. Moving
// is queued with the note's other changes, so it works offline.
import {
  isPrivateNotebook,
  notebookDotColour,
  SHOW_PRIVATE_NOTEBOOKS_KEY,
  type CombinedNote,
} from "@justnoted/core";
import { IconFileOff, IconLock } from "@/components/icons";
import * as haptics from "@/lib/haptics";
import { useMemo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { Row } from "@/components/notebook-sheets";
import { moveTree } from "@/lib/notebook-rules";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export function MoveToNotebookSheet({ note, visible, onClose }: { note: CombinedNote | null; visible: boolean; onClose: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const showPrivate = notes.getPref(SHOW_PRIVATE_NOTEBOOKS_KEY) !== "0";
  const current = note ? (notes.getNote(note.id)?.notebookId ?? note.notebookId ?? null) : null;

  const tree = useMemo(() => moveTree(notes.notebooks, { showPrivate, current }), [notes.notebooks, showPrivate, current]);

  const pick = (id: string | null) => {
    if (!note) return;
    if (id !== current) {
      haptics.select();
      notes.moveNote(note, id);
    }
    onClose();
  };

  const canMove = !!note && note.source === "supabase" && notes.signedIn;

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Move to notebook">
      <Text style={s.title} accessibilityRole="header">
        Move to notebook
      </Text>
      {!canMove ? (
        <Text style={s.empty}>
          {notes.signedIn ? "Notebooks are for notes in your account. Move this note to your account first." : "Sign in to use notebooks."}
        </Text>
      ) : (
        <ScrollView style={{ maxHeight: 460 }}>
          <Row
            icon={<IconFileOff size={18} color={theme.colors.ink4} />}
            label="Loose notes (no notebook)"
            selected={current === null}
            onPress={() => pick(null)}
          />
          <View style={s.sep} />
          {tree.length === 0 ? <Text style={s.empty}>No notebooks yet.</Text> : null}
          {tree.map((n) => (
            <View key={n.notebook.id}>
              <Row
                dot={notebookDotColour(n.notebook) ?? theme.colors.accentFill}
                label={n.notebook.name}
                trailing={isPrivateNotebook(n.notebook) ? <IconLock size={14} color={theme.colors.ink4} /> : null}
                selected={current === n.notebook.id}
                onPress={() => pick(n.notebook.id)}
              />
              {n.sections.map((c) => (
                <View key={c.notebook.id} style={s.section}>
                  <Row
                    dot={notebookDotColour(c.notebook) ?? theme.colors.accentFill}
                    label={c.notebook.name}
                    trailing={isPrivateNotebook(c.notebook) ? <IconLock size={14} color={theme.colors.ink4} /> : null}
                    selected={current === c.notebook.id}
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

const styles = ({ colors, space, type }: Theme) =>
  StyleSheet.create({
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.sm },
    empty: { color: colors.ink4, fontSize: type.meta, paddingVertical: space.md, lineHeight: 19 },
    sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginVertical: space.xs },
    section: { paddingLeft: space.xl },
  });
