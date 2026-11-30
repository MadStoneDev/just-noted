// "LOCAL" / "PROD" pill, so it's obvious which backend the app talks to.
// Shown in dev builds, and in any build that isn't on production. Tap for details.
import { Alert, Pressable, StyleSheet, Text } from "react-native";
import { backend, env } from "@/lib/env";
import { useTheme } from "@/theme";

export function BackendBadge() {
  const { colors } = useTheme();
  if (!__DEV__ && backend.kind === "production") return null;
  const local = backend.kind === "local";
  const bg = local ? colors.warn : backend.kind === "production" ? colors.dangerStrong : colors.ink3;
  return (
    <Pressable
      onPress={() =>
        Alert.alert(
          `Backend: ${backend.label}`,
          `Supabase: ${env.supabaseUrl}\nAPI: ${env.apiUrl}\nTurnstile key: ${env.turnstileSiteKey ? env.turnstileSiteKey.slice(0, 12) + "…" : "(none)"}\nOn-device data: ${backend.storagePrefix ? `separate (${backend.storagePrefix}*)` : "production"}`,
        )
      }
      accessibilityRole="button"
      accessibilityLabel={`Backend ${backend.label}`}
      hitSlop={6}
      style={[styles.pill, { backgroundColor: bg }]}
    >
      <Text style={styles.text}>{backend.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, marginHorizontal: 4 },
  text: { color: "#fff", fontSize: 12, fontWeight: "800", letterSpacing: 0.6 },
});
