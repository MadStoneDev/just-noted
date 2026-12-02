import Constants from "expo-constants";
import { versionLine } from "@/lib/app-info";
import { router } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { confirmSignOut, statusLine } from "@/components/account-actions";
import { crashEditorForTest } from "@/editor/recovery";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { accountName } from "@/components/account-sheet";
import * as haptics from "@/lib/haptics";
import {
  IconAlertTriangle,
  IconBug,
  IconChevronRight,
  IconCloudCheck,
  IconCloudUpload,
  IconDeviceMobile,
  IconHistory,
  IconInfoCircle,
  IconLogout,
  IconNotebook,
  IconRefresh,
  IconRoute,
  IconServer,
  IconSettings,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUser,
  IconVibration,
} from "@/components/icons";
import { useTheme, type Theme } from "@/theme";

type Icon = typeof IconSettings;

function Row({
  icon: I,
  label,
  detail,
  onPress,
  danger,
  value,
  last,
}: {
  icon?: Icon;
  label: string;
  detail?: string;
  onPress?: () => void;
  danger?: boolean;
  /** Shown on the right (a count, a plan). */
  value?: string;
  last?: boolean;
}) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [s.row, last && s.rowLast, pressed && s.pressed]}
      accessibilityRole={onPress ? "button" : "text"}
    >
      {I ? <I size={20} strokeWidth={1.8} color={danger ? theme.colors.dangerStrong : theme.colors.ink3} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[s.label, danger && s.danger]}>{label}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
      </View>
      {value ? <Text style={s.value}>{value}</Text> : null}
      {onPress && !danger ? <IconChevronRight size={18} color={theme.colors.ink5} /> : null}
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <>
      <Text style={s.section} accessibilityRole="header">
        {title}
      </Text>
      <View style={s.group}>{children}</View>
    </>
  );
}

/** "3 of 10" / "3" (unlimited). */
function ofLimit(n: number, max: number): string {
  return max < 0 ? `${n}` : `${n} of ${max}`;
}

export default function Settings() {
  const auth = useAuth();
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [busy, setBusy] = useState(false);
  const [devTaps, setDevTaps] = useState(0);
  const [hapticInfo, setHapticInfo] = useState("");
  const devMenu = __DEV__ || devTaps >= 7;
  const others = auth.accounts.accounts.length - (auth.activeId ? 1 : 0);
  const plan = notes.plan;
  const email = auth.activeEmail;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <View style={s.profile}>
        <View style={[s.avatar, !auth.activeId && s.avatarGuest]}>
          {auth.activeId ? <Text style={s.avatarText}>{(email ?? "?").slice(0, 1).toUpperCase()}</Text> : <IconUser size={26} color={theme.colors.ink3} strokeWidth={1.8} />}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.name} numberOfLines={1}>
            {auth.activeId ? accountName(email, auth.session?.user?.user_metadata) : "Not signed in"}
          </Text>
          <Text style={s.email} numberOfLines={1}>
            {auth.activeId ? email : "Notes on this phone"}
          </Text>
        </View>
        {plan ? <Text style={s.badge}>{plan.tier === "scribe" ? "Scribe" : "Draft"}</Text> : null}
      </View>

      <Section title="Account">
        {auth.activeId ? (
          <>
            <Row
              icon={IconUser}
              label="Accounts on this phone"
              detail={`${others > 0 ? `${others + 1} accounts · ` : ""}Switch, add or sign out`}
              onPress={() => router.push("/accounts")}
            />
            {auth.session === null && notes.online ? (
              <Row icon={IconAlertTriangle} label="Sign in again" detail="This account's session has ended. Your notes stay on this phone; sign in to sync them." onPress={() => router.push("/sign-in")} />
            ) : null}
            <Row
              icon={IconLogout}
              label={busy ? "Syncing before signing out…" : "Sign out"}
              danger
              last
              onPress={busy ? undefined : () => confirmSignOut(auth, notes, setBusy, () => router.back())}
            />
          </>
        ) : (
          <>
            <Row icon={IconUser} label="Sign in (optional)" detail="Adds sync with your JustNoted account. The app works fully without it." onPress={() => router.push("/sign-in")} last={!auth.accounts.parked.length} />
            {auth.accounts.parked.length ? (
              <Row icon={IconCloudUpload} label="Signed-out accounts" detail="Their unsynced notes are kept on this phone" onPress={() => router.push("/accounts")} last />
            ) : null}
          </>
        )}
      </Section>

      {auth.activeId && plan ? (
        <Section title="Plan & usage">
          <Row icon={IconSparkles} label="Plan" value={plan.tier === "scribe" ? "Scribe" : "Draft (free)"} />
          <Row icon={IconNotebook} label="Notebooks" value={ofLimit(plan.notebookCount, plan.limits.maxNotebooks)} />
          <Row icon={IconHistory} label="Version history" value={`${plan.limits.autosaveVersionCap} per note`} />
          <Row icon={IconTrash} label="Trash keeps notes for" value={`${plan.retention.retentionDays} days`} last />
        </Section>
      ) : null}

      <Section title="Sync & data">
        {auth.activeId ? (
          <>
            <Row icon={notes.status === "problem" ? IconAlertTriangle : IconCloudCheck} label={statusLine(notes)} />
            {notes.unsyncedCount > 0 && notes.online ? <Row icon={IconRefresh} label="Sync now" onPress={() => void notes.retrySync()} /> : null}
            <Row icon={IconTrash} label="Trash" onPress={() => router.push("/trash")} />
          </>
        ) : null}
        <Row
          icon={IconDeviceMobile}
          label="Notes saved only on this phone"
          detail={`${LOCAL_NOTES_NOTICE} Uninstalling the app deletes them.`}
          value={`${notes.localCount}`}
          last={!(auth.activeId && notes.localCount > 0)}
        />
        {auth.activeId && notes.localCount > 0 ? (
          <Row
            icon={IconCloudUpload}
            label={`Move ${notes.localCount} ${notes.localCount === 1 ? "note" : "notes"} to my account`}
            detail="They sync and are backed up. Works offline: they go up when there's a connection."
            onPress={() => notes.moveLocalToAccount()}
            last
          />
        ) : null}
      </Section>

      <Section title="Appearance">
        <Row icon={IconSunMoon} label="Theme" detail="Light or dark follows your phone's setting." last />
      </Section>

      <Section title="About">
        <Row icon={IconRoute} label="Roadmap" detail="What's coming, vote and suggest features" onPress={() => router.push("/roadmap")} />
        <Row
          icon={IconInfoCircle}
          label={versionLine({
            version: Constants.expoConfig?.version,
            build: (Constants.expoConfig?.extra as { build?: number } | undefined)?.build,
            commit: (Constants.expoConfig?.extra as { commit?: string | null } | undefined)?.commit,
          })}
          onPress={devMenu ? undefined : () => setDevTaps((t) => t + 1)}
        />
        <Row icon={IconServer} label="Server" detail={env.apiUrl} last />
      </Section>

      {devMenu ? (
        <Section title="Testing">
          <Row
            icon={IconVibration}
            label="Haptics: tap, tick, warning"
            detail={hapticInfo || "Plays the task-tick tap, then a tick, then the conflict warning. Shows how they were played."}
            onPress={() => {
              haptics.tap();
              const first = haptics.lastHaptic;
              setTimeout(() => haptics.select(), 700);
              setTimeout(() => {
                haptics.warn();
                setHapticInfo(`${first} · ${haptics.lastHaptic}`);
              }, 1400);
            }}
          />
          <Row
            icon={IconBug}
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
            last
          />
        </Section>
      ) : null}
    </ScrollView>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    section: { color: colors.ink4, fontSize: type.label, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, marginTop: space.xl, marginBottom: space.sm, marginHorizontal: space.lg },
    group: { marginHorizontal: space.lg, backgroundColor: colors.raised, borderRadius: radius.lg, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    rowLast: { borderBottomWidth: 0 },
    value: { color: colors.ink3, fontSize: type.meta },
    profile: { flexDirection: "row", alignItems: "center", gap: space.md, marginHorizontal: space.lg, marginTop: space.lg },
    avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.accentFill, alignItems: "center", justifyContent: "center" },
    avatarGuest: { backgroundColor: colors.raisedSoft },
    avatarText: { color: colors.accentOnFill, fontSize: type.heading, fontWeight: "700" },
    name: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    email: { color: colors.ink3, fontSize: type.meta, marginTop: 2 },
    badge: {
      color: colors.accentText,
      backgroundColor: colors.accentTint,
      borderColor: colors.accentTintBorder,
      borderWidth: 1,
      fontSize: type.label,
      fontWeight: "600",
      paddingHorizontal: space.sm,
      paddingVertical: 2,
      borderRadius: radius.sm,
      overflow: "hidden",
    },
    pressed: { backgroundColor: colors.raisedSoft },
    label: { color: colors.ink, fontSize: type.body },
    detail: { color: colors.ink4, fontSize: type.meta, marginTop: 2 },
    danger: { color: colors.dangerStrong },
  });
