// The accounts on this phone (up to five): switch, add, sign out; and the
// notes signed-out accounts left parked here. PLAN.md §4, §3.
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { confirmSignOut, statusLine, switchAccount } from "@/components/account-actions";
import { IconAlertTriangle, IconCheck } from "@/components/icons";
import { MAX_ACCOUNTS } from "@/lib/accounts";
import { useAuth } from "@/lib/auth";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";

export default function Accounts() {
  const auth = useAuth();
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [busy, setBusy] = useState<string | null>(null);
  const { accounts, activeId, parked } = auth.accounts;

  const waiting = (id: string) => {
    const n = notes.waitingIn(id);
    return n ? `${n} ${n === 1 ? "note" : "notes"} waiting to sync` : null;
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <Text style={s.section}>On this phone</Text>
      <View style={s.group}>
        {accounts.map((a) => {
          const active = a.id === activeId;
          const detail = active ? statusLine(notes) : waiting(a.id) ?? "Tap to switch";
          return (
            <Pressable
              key={a.id}
              disabled={active || !!busy}
              onPress={async () => {
                if (await switchAccount(notes, a.id, (on) => setBusy(on ? a.id : null))) router.back();
              }}
              style={({ pressed }) => [s.row, s.between, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${a.email}${active ? ", active" : ""}`}
            >
              <View style={{ flex: 1 }}>
                <Text style={s.label}>{a.email || "Account"}</Text>
                <Text style={[s.detail, active && notes.status === "problem" && s.warn]}>{detail}</Text>
              </View>
              {busy === a.id ? <ActivityIndicator color={theme.colors.accentText} /> : active ? <IconCheck size={20} color={theme.colors.accentText} /> : null}
            </Pressable>
          );
        })}
        {accounts.length < MAX_ACCOUNTS ? (
          <Pressable onPress={() => router.push("/sign-in")} style={({ pressed }) => [s.row, pressed && s.pressed]} accessibilityRole="button">
            <Text style={[s.label, s.accent]}>{accounts.length ? "Add another account" : "Sign in"}</Text>
          </Pressable>
        ) : (
          <View style={s.row}>
            <Text style={s.detail}>{`Up to ${MAX_ACCOUNTS} accounts per phone. Sign one out to add another.`}</Text>
          </View>
        )}
      </View>

      {activeId ? (
        <>
          <Text style={s.section}>Sync</Text>
          <View style={s.group}>
            <View style={[s.row, s.inline]}>
              {notes.status === "problem" ? <IconAlertTriangle size={18} color={theme.colors.warn} /> : null}
              <Text style={[s.label, { flex: 1 }]}>{statusLine(notes)}</Text>
            </View>
            {notes.unsyncedCount > 0 ? (
              <Pressable
                onPress={async () => {
                  setBusy("retry");
                  await notes.retrySync().finally(() => setBusy(null));
                }}
                disabled={!!busy}
                style={({ pressed }) => [s.row, pressed && s.pressed]}
                accessibilityRole="button"
              >
                {busy === "retry" ? <ActivityIndicator color={theme.colors.accentText} /> : <Text style={[s.label, s.accent]}>Retry now</Text>}
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => confirmSignOut(auth, notes, (on) => setBusy(on ? "signout" : null))}
              disabled={!!busy}
              style={({ pressed }) => [s.row, pressed && s.pressed]}
              accessibilityRole="button"
            >
              {busy === "signout" ? (
                <View style={s.inline}>
                  <ActivityIndicator color={theme.colors.accentText} />
                  <Text style={s.detail}>Syncing before signing out…</Text>
                </View>
              ) : (
                <Text style={[s.label, s.danger]}>{`Sign out of ${auth.activeEmail || "this account"}`}</Text>
              )}
            </Pressable>
          </View>
        </>
      ) : null}

      {parked.length ? (
        <>
          <Text style={s.section}>Signed-out accounts</Text>
          <View style={s.group}>
            {parked.map((p) => {
              const n = notes.waitingIn(p.id);
              return (
                <View key={p.id} style={s.row}>
                  <Text style={s.label}>{p.email || "Account"}</Text>
                  <Text style={s.detail}>
                    {n
                      ? `${n} ${n === 1 ? "note" : "notes"} not synced yet, kept on this phone. Sign in to this account to sync ${n === 1 ? "it" : "them"}.`
                      : "Its notes are kept on this phone until you sign in again."}
                  </Text>
                  <View style={[s.inline, { marginTop: 8 }]}>
                    <Pressable onPress={() => router.push({ pathname: "/sign-in", params: { email: p.email } })} accessibilityRole="button" hitSlop={8}>
                      <Text style={s.accent}>Sign in</Text>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        showAlert(
                          "Discard these notes from this phone?",
                          n
                            ? `${n} ${n === 1 ? "note has" : "notes have"} changes that never reached the server. They will be lost. Notes already synced stay in the account.`
                            : "Notes already synced stay in the account.",
                          [
                            { text: "Cancel", style: "cancel" },
                            { text: "Discard", style: "destructive", onPress: () => notes.discardParked(p.id) },
                          ],
                        )
                      }
                      accessibilityRole="button"
                      hitSlop={8}
                    >
                      <Text style={s.danger}>Discard</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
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
    between: { flexDirection: "row", alignItems: "center", gap: space.sm },
    inline: { flexDirection: "row", alignItems: "center", gap: space.lg },
    pressed: { backgroundColor: colors.raisedSoft },
    label: { color: colors.ink, fontSize: type.body },
    detail: { color: colors.ink4, fontSize: type.meta, marginTop: 2 },
    accent: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    danger: { color: colors.dangerStrong, fontSize: type.body },
    warn: { color: colors.warn },
  });
