import Constants from "expo-constants";
import { router } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { confirmSignOut, statusLine } from "@/components/account-actions";
import { crashEditorForTest } from "@/editor/recovery";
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
  const auth = useAuth();
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [busy, setBusy] = useState(false);
  const [devTaps, setDevTaps] = useState(0);
  const devMenu = __DEV__ || devTaps >= 7;
  const others = auth.accounts.accounts.length - (auth.activeId ? 1 : 0);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <Text style={s.section}>Account</Text>
      <View style={s.group}>
        {auth.activeId ? (
          <>
            <Row
              label={auth.activeEmail || "Signed in"}
              detail={`${others > 0 ? `+${others} more on this phone · ` : ""}Switch, add or sign out`}
              onPress={() => router.push("/accounts")}
            />
            {auth.session === null && notes.online ? (
              <Row label="Sign in again" detail="This account's session has ended. Your notes stay on this phone; sign in to sync them." onPress={() => router.push("/sign-in")} />
            ) : null}
            <Row label="Trash" onPress={() => router.push("/trash")} />
            <Row
              label={busy ? "Syncing before signing out…" : "Sign out"}
              danger
              onPress={busy ? undefined : () => confirmSignOut(auth, notes, setBusy, () => router.back())}
            />
          </>
        ) : (
          <>
            <Row label="Sign in (optional)" detail="Adds sync with your JustNoted account. The app works fully without it." onPress={() => router.push("/sign-in")} />
            {auth.accounts.parked.length ? (
              <Row label="Signed-out accounts" detail="Their unsynced notes are kept on this phone" onPress={() => router.push("/accounts")} />
            ) : null}
          </>
        )}
      </View>

      {auth.activeId ? (
        <>
          <Text style={s.section}>Sync</Text>
          <View style={s.group}>
            <Row label={statusLine(notes)} />
            {notes.unsyncedCount > 0 ? <Row label="Retry now" onPress={() => void notes.retrySync()} /> : null}
          </View>
        </>
      ) : null}

      <Text style={s.section}>Local notes</Text>
      <View style={s.group}>
        <Row label="Saved only on this phone" detail={`${LOCAL_NOTES_NOTICE} Uninstalling the app deletes them.`} />
        {auth.activeId && notes.localCount > 0 ? (
          <Row
            label={`Move ${notes.localCount} ${notes.localCount === 1 ? "note" : "notes"} to my account`}
            detail="They sync and are backed up. Works offline: they go up when there's a connection."
            onPress={() => notes.moveLocalToAccount()}
          />
        ) : null}
      </View>

      <Text style={s.section}>About</Text>
      <View style={s.group}>
        <Row label="Version" detail={`${Constants.expoConfig?.version ?? "?"}`} onPress={devMenu ? undefined : () => setDevTaps((t) => t + 1)} />
        <Row label="Server" detail={env.apiUrl} />
      </View>

      {devMenu ? (
        <>
          <Text style={s.section}>Testing</Text>
          <View style={s.group}>
            <Row
              label="Crash the editor"
              detail={
                Platform.OS === "android"
                  ? "Kills the editor's WebView renderer (chrome://crash). The open note should come back with everything you typed."
                  : "Simulates the WebView content process ending (iOS can't kill it from the app). The open note should come back with everything you typed."
              }
              onPress={() => {
                crashEditorForTest();
                router.back();
              }}
            />
          </View>
        </>
      ) : null}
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
