// A one-field dialog (Alert.prompt is iOS-only): the editor's link URL, a new
// notebook's name.
import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from "react-native";
import Animated from "react-native-reanimated";
import { useKeyboardLift } from "@/components/keyboard-lift";
import { useTheme, type Theme } from "@/theme";

export function TextPrompt({
  title,
  initial = "",
  placeholder,
  okLabel,
  keyboardType,
  autoCapitalize = "sentences",
  maxLength,
  onDone,
}: {
  /** Shown while non-null. */
  title: string | null;
  initial?: string;
  placeholder?: string;
  okLabel: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: "none" | "sentences" | "words";
  maxLength?: number;
  /** The trimmed text, or null when cancelled or left empty (or unchanged from `initial`). */
  onDone: (text: string | null) => void;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const lift = useKeyboardLift(theme.space.xl);
  const [value, setValue] = useState(initial);
  useEffect(() => {
    if (title) setValue(initial);
  }, [title, initial]);
  const submit = () => {
    const v = value.trim();
    onDone(v && v !== initial.trim() ? v : null);
  };
  return (
    <Modal visible={!!title} transparent animationType="fade" onRequestClose={() => onDone(null)}>
      <Animated.View style={[s.scrim, lift]}>
        <View style={s.card}>
          <Text style={s.title}>{title ?? ""}</Text>
          <TextInput
            value={value}
            onChangeText={setValue}
            autoFocus
            autoCapitalize={autoCapitalize}
            autoCorrect={false}
            keyboardType={keyboardType}
            returnKeyType="done"
            onSubmitEditing={submit}
            placeholder={placeholder}
            maxLength={maxLength}
            style={s.input}
            placeholderTextColor={theme.colors.ink4}
            accessibilityLabel={title ?? undefined}
          />
          <View style={s.actions}>
            <Pressable onPress={() => onDone(null)} accessibilityRole="button" hitSlop={8}>
              <Text style={s.cancel}>Cancel</Text>
            </Pressable>
            <Pressable onPress={submit} accessibilityRole="button" hitSlop={8}>
              <Text style={s.ok}>{okLabel}</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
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
