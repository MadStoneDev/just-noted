// The avatar's account sheet: who's signed in, sync status (with Sync now),
// the accounts on this phone (tap to switch) and Add account, Settings, and
// Sign out. Without an account: where notes live, Sign in, Settings.
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { confirmSignOut, statusLine, switchAccount } from "@/components/account-actions";
import { BottomSheet } from "@/components/bottom-sheet";
import { IconAlertTriangle, IconCheck, IconCloudCheck, IconCloudUpload, IconLogout, IconPlus, IconSettings, IconUser } from "@/components/icons";
import { ACCOUNTS_FULL_MESSAGE, MAX_ACCOUNTS } from "@/lib/accounts";
import { useAuth } from "@/lib/auth";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

/** The name to show: the profile's display name if the session has one, else the email's local part. */
export function accountName(email: string | null, meta?: Record<string, unknown> | null): string {
  const n = meta && (meta.display_name ?? meta.full_name ?? meta.name);
  if (typeof n === "string" && n.trim()) return n.trim();
  return email ? email.split("@")[0] : "Account";
}

export function AccountSheet({ visible, onClose, onNavigate }: { visible: boolean; onClose: () => void; /** Before leaving for another screen (closes the drawer). */ onNavigate?: () => void }) {
  const auth = useAuth();
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [busy, setBusy] = useState<string | null>(null);
  const { accounts, activeId } = auth.accounts;
  const email = auth.activeEmail;
  const go = (path: "/settings" | "/sign-in" | "/accounts") => {
    onClose();
    onNavigate?.();
    router.push(path);
  };

  const Row = ({ icon: I, label, onPress, danger }: { icon: typeof IconSettings; label: string; onPress: () => void; danger?: boolean }) => (
    <Pressable onPress={onPress} style={({ pressed }) => [s.row, pressed && s.pressed]} accessibilityRole="button">
      <I size={20} strokeWidth={1.8} color={danger ? theme.colors.dangerStrong : theme.colors.ink3} />
      <Text style={[s.rowText, danger && { color: theme.colors.dangerStrong }]}>{label}</Text>
    </Pressable>
  );

  if (!activeId) {
    return (
      <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Account">
        <View style={s.head}>
          <View style={[s.avatar, s.avatarGuest]}>
            <IconUser size={26} color={theme.colors.ink3} strokeWidth={1.8} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.name}>Not signed in</Text>
            <Text style={s.email}>Notes on this phone</Text>
          </View>
        </View>
        <Text style={s.notice}>{LOCAL_NOTES_NOTICE}</Text>
        <Pressable onPress={() => go("/sign-in")} style={({ pressed }) => [s.primary, pressed && { opacity: 0.85 }]} accessibilityRole="button">
          <Text style={s.primaryText}>Sign in</Text>
        </Pressable>
        <View style={s.sep} />
        <Row icon={IconSettings} label="Settings" onPress={() => go("/settings")} />
      </BottomSheet>
    );
  }

  const problem = notes.status === "problem";
  const SyncIcon = problem ? IconAlertTriangle : notes.unsyncedCount > 0 ? IconCloudUpload : IconCloudCheck;
  const syncColor = problem ? theme.colors.warn : notes.unsyncedCount > 0 ? theme.colors.ink4 : theme.colors.accentText;

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Account">
      <ScrollView>
        <View style={s.head}>
          <View style={s.avatar}>
            <Text style={s.avatarText}>{(email ?? "?").slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>
              {accountName(email, auth.session?.user?.user_metadata)}
            </Text>
            <Text style={s.email} numberOfLines={1}>
              {email}
            </Text>
          </View>
        </View>

        <View style={s.sync}>
          <SyncIcon size={18} color={syncColor} strokeWidth={1.8} />
          <Text style={[s.syncText, problem && { color: theme.colors.warn }]}>{statusLine(notes)}</Text>
          {notes.online && notes.unsyncedCount > 0 ? (
            <Pressable
              onPress={async () => {
                setBusy("sync");
                await notes.retrySync().finally(() => setBusy(null));
              }}
              disabled={!!busy}
              accessibilityRole="button"
              hitSlop={8}
            >
              {busy === "sync" ? <ActivityIndicator size="small" color={theme.colors.accentText} /> : <Text style={s.link}>Sync now</Text>}
            </Pressable>
          ) : null}
        </View>

        <Text style={s.section}>Accounts on this phone</Text>
        {accounts.map((a) => {
          const active = a.id === activeId;
          const waiting = active ? 0 : notes.waitingIn(a.id);
          return (
            <Pressable
              key={a.id}
              disabled={active || !!busy}
              onPress={async () => {
                if (await switchAccount(notes, a.id, (on) => setBusy(on ? a.id : null))) onClose();
              }}
              style={({ pressed }) => [s.acct, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${a.email}${active ? ", active" : ", switch to this account"}`}
            >
              <View style={[s.miniAvatar, !active && s.miniAvatarIdle]}>
                <Text style={[s.miniAvatarText, !active && { color: theme.colors.ink3 }]}>{a.email.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.acctEmail} numberOfLines={1}>
                  {a.email}
                </Text>
                {waiting ? <Text style={s.acctMeta}>{`${waiting} ${waiting === 1 ? "note" : "notes"} waiting to sync`}</Text> : null}
              </View>
              {busy === a.id ? <ActivityIndicator color={theme.colors.accentText} /> : active ? <IconCheck size={18} color={theme.colors.accentText} /> : null}
            </Pressable>
          );
        })}
        {auth.accounts.parked.map((p) => {
          const n = notes.waitingIn(p.id);
          return (
            <Pressable
              key={p.id}
              onPress={() => {
                onClose();
                onNavigate?.();
                router.push({ pathname: "/sign-in", params: { email: p.email } });
              }}
              style={({ pressed }) => [s.acct, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`${p.email}, signed out${n ? `, ${n} waiting` : ""}. Sign in`}
            >
              <View style={[s.miniAvatar, s.miniAvatarIdle]}>
                <Text style={[s.miniAvatarText, { color: theme.colors.ink4 }]}>{p.email.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.acctEmail, { color: theme.colors.ink3 }]} numberOfLines={1}>
                  {p.email}
                </Text>
                <Text style={s.acctMeta}>{n ? `Signed out · ${n} waiting · tap to sign in` : "Signed out · tap to sign in"}</Text>
              </View>
            </Pressable>
          );
        })}
        {accounts.length < MAX_ACCOUNTS ? (
          <Row icon={IconPlus} label="Add account" onPress={() => go("/sign-in")} />
        ) : (
          <Text style={s.acctMeta}>{ACCOUNTS_FULL_MESSAGE}</Text>
        )}
        <Row icon={IconUser} label="Manage accounts" onPress={() => go("/accounts")} />

        <View style={s.sep} />
        <Row icon={IconSettings} label="Settings" onPress={() => go("/settings")} />
        <Row
          icon={IconLogout}
          label="Sign out"
          danger
          onPress={() => {
            onClose();
            setTimeout(() => confirmSignOut(auth, notes, (on) => setBusy(on ? "signout" : null)), 250);
          }}
        />
      </ScrollView>
    </BottomSheet>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.md, marginBottom: space.md },
    avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.accentFill, alignItems: "center", justifyContent: "center" },
    avatarGuest: { backgroundColor: colors.raisedSoft },
    avatarText: { color: colors.accentOnFill, fontSize: type.heading, fontWeight: "700" },
    name: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    email: { color: colors.ink3, fontSize: type.meta, marginTop: 2 },
    notice: { color: colors.ink2, fontSize: type.body - 1, lineHeight: 21, marginBottom: space.md },
    sync: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      backgroundColor: colors.canvas,
      borderRadius: radius.md,
      padding: space.md,
      marginBottom: space.md,
    },
    syncText: { flex: 1, color: colors.ink2, fontSize: type.meta },
    link: { color: colors.accentText, fontSize: type.meta, fontWeight: "600" },
    section: { color: colors.ink4, fontSize: type.label, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.6, marginTop: space.sm, marginBottom: space.xs },
    acct: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.sm },
    miniAvatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.accentFill, alignItems: "center", justifyContent: "center" },
    miniAvatarIdle: { backgroundColor: colors.raisedSoft },
    miniAvatarText: { color: colors.accentOnFill, fontSize: type.meta, fontWeight: "700" },
    acctEmail: { color: colors.ink, fontSize: type.body - 1 },
    acctMeta: { color: colors.ink4, fontSize: type.label, marginTop: 2 },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.sm },
    rowText: { color: colors.ink, fontSize: type.body },
    pressed: { backgroundColor: colors.raisedSoft },
    sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginVertical: space.sm },
    primary: { backgroundColor: colors.accentFill, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center", marginBottom: space.sm },
    primaryText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
