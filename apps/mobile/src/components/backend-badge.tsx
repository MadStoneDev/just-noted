// "LOCAL" / "PROD" pill, so it's obvious which backend the app talks to.
// Shown in dev builds, and in any build that isn't on production. Tap for details.
import { Pressable, StyleSheet, Text } from "react-native";
import { backend, env } from "@/lib/env";
import { useTheme } from "@/theme";
import { showAlert } from "@/components/dialog";

export function BackendBadge() {
  const { colors } = useTheme();
  if (!__DEV__ && backend.kind === "production" && !backend.mismatch) return null;
  const local = backend.kind === "local";
  const bg = backend.mismatch ? colors.dangerStrong : local ? colors.warn : backend.kind === "production" ? colors.dangerStrong : colors.ink3;
  return (
    <Pressable
      onPress={() =>
        showAlert(
          backend.mismatch ? `Backend: ${backend.label} (NOT what this build asked for)` : `Backend: ${backend.label}`,
          `${backend.mismatch ? "This build was started for a different backend, but its Supabase URL is the one below. Restart Metro with `npm run mobile:local-stack`.\n\n" : ""}Supabase: ${env.supabaseUrl}\nAPI: ${env.apiUrl}\nTurnstile key: ${env.turnstileSiteKey ? env.turnstileSiteKey.slice(0, 12) + "…" : "(none)"}\nOn-device data: ${backend.storagePrefix ? `separate (${backend.storagePrefix}*)` : "production"}`,
        )
      }
      accessibilityRole="button"
      accessibilityLabel={`Backend ${backend.label}`}
      hitSlop={6}
      style={[styles.pill, { backgroundColor: bg }]}
    >
      <Text style={styles.text}>{backend.mismatch ? `${backend.label}?!` : backend.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, marginHorizontal: 4 },
  text: { color: "#fff", fontSize: 12, fontWeight: "800", letterSpacing: 0.6 },
});
