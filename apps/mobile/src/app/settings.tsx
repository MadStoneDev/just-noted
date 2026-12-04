import Constants from "expo-constants";
import { versionLine } from "@/lib/app-info";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { confirmSignOut, statusLine } from "@/components/account-actions";
import { useAuth } from "@/lib/auth";
import { LOCAL_NOTES_NOTICE, useNotes } from "@/sync/notes-provider";
import { accountName } from "@/components/account-sheet";
import { ChoiceRow, GroupCaption, Row, Section } from "@/components/settings-rows";
import { ON_OPEN_OPTIONS, ON_OPEN_TITLE } from "@justnoted/core";
import { showAlert } from "@/components/dialog";
import { useBilling } from "@/billing/billing-provider";
import {
  IconAlertTriangle,
  IconCloudCheck,
  IconCloudUpload,
  IconDeviceMobile,
  IconHistory,
  IconInfoCircle,
  IconLogout,
  IconNotebook,
  IconRefresh,
  IconRoute,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUser,
  IconUserX,
} from "@/components/icons";
import { useTheme, type Theme } from "@/theme";

/** "3 of 10" / "3" (unlimited). */
function ofLimit(n: number, max: number): string {
  return max < 0 ? `${n}` : `${n} of ${max}`;
}

export default function Settings() {
  const auth = useAuth();
  const notes = useNotes();
  const billing = useBilling();
  const theme = useTheme();
  const s = styles(theme);
  const [busy, setBusy] = useState(false);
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
              onPress={busy ? undefined : () => confirmSignOut(auth, notes, setBusy, () => router.back())}
            />
            <Row icon={IconUserX} label="Delete account" danger last onPress={() => router.push("/delete-account")} testID="settings-delete-account" />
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
          <Row
            icon={IconSparkles}
            label="Plan"
            detail={billing.canUpsell && plan.tier !== "scribe" ? "Get Scribe, restore purchases" : "Where it's billed, manage subscription"}
            value={plan.tier === "scribe" ? "Scribe" : "Draft (free)"}
            onPress={() => router.push("/plan")}
            testID="settings-plan"
          />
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

      <Section title="Appearance" footer={auth.activeId ? "Saved to your account, so the website does the same." : undefined}>
        <Row icon={IconSunMoon} label="Theme" detail="Light or dark follows your phone's setting." last={!auth.activeId} />
        {auth.activeId ? (
          <View testID="startup-pref">
            <GroupCaption text={ON_OPEN_TITLE} />
            {ON_OPEN_OPTIONS.map((opt, i) => (
              <ChoiceRow
                key={opt.value}
                label={opt.label}
                detail={opt.detail}
                selected={notes.onOpen === opt.value}
                testID={`on-open-${opt.value}`}
                last={i === ON_OPEN_OPTIONS.length - 1}
                onPress={() => {
                  if (notes.onOpen === opt.value) return;
                  void notes.setOnOpen(opt.value).then((r) => {
                    if (!r.ok) showAlert("Not saved", r.error);
                  });
                }}
              />
            ))}
          </View>
        ) : null}
      </Section>

      <Section title="About">
        <Row icon={IconRoute} label="Roadmap" detail="What's coming, vote and suggest features" onPress={() => router.push("/roadmap")} />
        <Row
          icon={IconInfoCircle}
          label={versionLine({
            version: Constants.expoConfig?.version,
            build: (Constants.expoConfig?.extra as { build?: number } | undefined)?.build,
          })}
          detail="Privacy, terms, support and licences"
          onPress={() => router.push("/about")}
          testID="settings-about"
          last
        />
      </Section>
    </ScrollView>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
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
  });
