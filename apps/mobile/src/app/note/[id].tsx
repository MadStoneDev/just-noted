import { noteToReadableText, type CombinedNote } from "@justnoted/core";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text } from "react-native";
import { fetchNote, loadedNote } from "@/lib/notes";
import { useTheme, type Theme } from "@/theme";

// Read-only, plain text (milestone a). The editor arrives in (b).
export default function NoteView() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const s = styles(theme);
  const [note, setNote] = useState<CombinedNote | null | undefined>(() => loadedNote(id));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (note !== undefined) return;
    fetchNote(id)
      .then(setNote)
      .catch(() => setFailed(true));
  }, [id, note]);

  if (failed) return <Text style={s.message}>Couldn't load this note.</Text>;
  if (note === undefined) return <ActivityIndicator style={{ marginTop: 32 }} color={theme.colors.accentText} />;
  if (note === null) return <Text style={s.message}>This note isn't available.</Text>;

  return (
    <>
      <Stack.Screen options={{ title: note.title || "Untitled" }} />
      <ScrollView style={s.scroll} contentContainerStyle={s.content} contentInsetAdjustmentBehavior="automatic">
        <Text style={s.title} selectable>
          {note.title || "Untitled"}
        </Text>
        <Text style={s.body} selectable>
          {noteToReadableText(note.content, note.contentFormat)}
        </Text>
      </ScrollView>
    </>
  );
}

const styles = ({ colors, type, space }: Theme) =>
  StyleSheet.create({
    scroll: { flex: 1, backgroundColor: colors.canvas },
    content: { padding: space.lg, paddingBottom: space.xxl * 2 },
    title: { color: colors.ink, fontSize: type.display, fontWeight: "700", marginBottom: space.lg },
    body: { color: colors.ink2, fontSize: type.body + 1, lineHeight: 26 },
    message: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, fontSize: type.body },
  });
