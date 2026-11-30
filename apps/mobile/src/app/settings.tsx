import Constants from "expo-constants";
import { router } from "expo-router";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

function Row({ label, detail, onPress, danger }: { label: string; detail?: string; onPress?: () => void; danger?: boolean }) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.row, pressed && s.pressed]} accessibilityRole={onPress ? "button" : "text"}>
      <Text style={[s.label, danger && s.danger]}>{label}</Text>
      {detail ? <Text style={s.detail}>{detail}</Text> : null}
    </Pressable>
  );
}

export default function Settings() {
  const { session, signOut } = useAuth();
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const unsynced = (["supabase", "redis"] as const).reduce((n, src) => n + (notes.engineFor(src)?.store.unsyncedIds().size ?? 0), 0);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <Text style={s.section}>Account</Text>
      <View style={s.group}>
        {session ? (
          <>
            <Row label={session.user.email ?? "Signed in"} />
            <Row label="Trash" onPress={() => router.push("/trash")} />
            <Row
              label="Sign out"
              danger
              onPress={() =>
                Alert.alert(
                  "Sign out?",
                  unsynced > 0
                    ? `${unsynced} ${unsynced === 1 ? "note hasn't" : "notes haven't"} synced yet. They stay on this phone and sync when you sign in again.`
                    : "Your notes stay in your account.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Sign out",
                      style: "destructive",
                      onPress: async () => {
                        await notes.flushOutbox().catch(() => {});
                        await signOut();
                        router.back();
                      },
                    },
                  ],
                )
              }
            />
          </>
        ) : (
          <Row label="Sign in (optional)" detail="Adds sync with your JustNoted account. The app works fully without it." onPress={() => router.push("/sign-in")} />
        )}
      </View>

      <Text style={s.section}>Local notes</Text>
      <View style={s.group}>
        <Row label="Saved only on this phone" detail={`${LOCAL_NOTES_NOTICE} Uninstalling the app deletes them.`} />
        {session && notes.localCount > 0 ? (
          <Row
            label={`Move ${notes.localCount} ${notes.localCount === 1 ? "note" : "notes"} to my account`}
            detail="They sync and are backed up. Works offline: they go up when there's a connection."
            onPress={() => notes.moveLocalToAccount()}
          />
        ) : null}
      </View>

      <Text style={s.section}>About</Text>
      <View style={s.group}>
        <Row label="Version" detail={`${Constants.expoConfig?.version ?? "?"}`} />
        <Row label="Server" detail={env.apiUrl} />
        {unsynced > 0 ? (
          <Row
            label="Waiting to sync"
            detail={`${unsynced} ${unsynced === 1 ? "note" : "notes"}${notes.serverNotReady ? " · the server doesn't accept app sync yet; they're safe on this phone and go up when it does" : ""}`}
          />
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    section: { color: colors.ink4, fontSize: type.label, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, marginTop: space.xl, marginBottom: space.sm, marginHorizontal: space.lg },
    group: { marginHorizontal: space.lg, backgroundColor: colors.raised, borderRadius: radius.lg, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline },
    row: { paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    pressed: { backgroundColor: colors.raisedSoft },
    label: { color: colors.ink, fontSize: type.body },
    detail: { color: colors.ink4, fontSize: type.meta, marginTop: 2 },
    danger: { color: colors.dangerStrong },
  });
