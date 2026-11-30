// A small "Enter URL" dialog (Alert.prompt is iOS-only), for the editor's
// link and image commands.
import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTheme, type Theme } from "@/theme";

export function UrlPrompt({ label, onDone }: { label: string | null; onDone: (url: string | null) => void }) {
  const theme = useTheme();
  const s = styles(theme);
  const [value, setValue] = useState("https://");
  useEffect(() => {
    if (label) setValue("https://");
  }, [label]);
  const submit = () => onDone(value.trim() && value.trim() !== "https://" ? value.trim() : null);
  return (
    <Modal visible={!!label} transparent animationType="fade" onRequestClose={() => onDone(null)}>
      <View style={s.scrim}>
        <View style={s.card}>
          <Text style={s.title}>{label ?? ""}</Text>
          <TextInput
            value={value}
            onChangeText={setValue}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={submit}
            style={s.input}
            placeholderTextColor={theme.colors.ink4}
            accessibilityLabel={label ?? "URL"}
          />
          <View style={s.actions}>
            <Pressable onPress={() => onDone(null)} accessibilityRole="button" hitSlop={8}>
              <Text style={s.cancel}>Cancel</Text>
            </Pressable>
            <Pressable onPress={submit} accessibilityRole="button" hitSlop={8}>
              <Text style={s.ok}>Add link</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = ({ colors, space, radius, type }: Theme) =>
  StyleSheet.create({
    scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", padding: space.xl },
    card: { backgroundColor: colors.raised, borderRadius: radius.lg, padding: space.lg, gap: space.md },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    input: {
      borderWidth: 1,
      borderColor: colors.borderControl,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      color: colors.ink,
      fontSize: type.body,
    },
    actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.xl },
    cancel: { color: colors.ink3, fontSize: type.body },
    ok: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
  });
