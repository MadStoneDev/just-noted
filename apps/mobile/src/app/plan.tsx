// Settings › Plan: the account's plan and where it's billed (docs/mobile/PLAN.md
// §5 "What each kind of subscriber sees"), Manage subscription for a plan
// bought in this phone's store, Restore purchases, and Get Scribe when this
// account may buy here. Usage and limits stay in Settings › Plan & usage.
import Constants from "expo-constants";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useBilling } from "@/billing/billing-provider";
import { planModel } from "@/billing/billing-rules";
import { openManage, restore } from "@/billing/purchases";
import { restoreMessage } from "@/billing/billing-rules";
import { showAlert } from "@/components/dialog";
import { Row, Section } from "@/components/settings-rows";
import { IconAlertTriangle, IconCalendarEvent, IconCreditCard, IconExternalLink, IconRefresh, IconSparkles } from "@/components/icons";
import { useAuth } from "@/lib/auth";
import * as haptics from "@/lib/haptics";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

const platform = Platform.OS === "ios" ? "ios" : "android";
const packageName =
  (Platform.OS === "ios" ? Constants.expoConfig?.ios?.bundleIdentifier : Constants.expoConfig?.android?.package) ?? "com.madstonedev.justnoted";

export default function PlanScreen() {
  const auth = useAuth();
  const notes = useNotes();
  const billing = useBilling();
  const theme = useTheme();
  const s = styles(theme);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (notes.online) void billing.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const status = billing.status;
  if (!auth.activeId) {
    return (
      <View style={[s.screen, s.center]}>
        <Text style={s.muted}>Sign in to see your plan.</Text>
      </View>
    );
  }
  if (!status) {
    // No billing answer yet: the plan's tier from /me/plan, if we have it.
    const tier = notes.plan?.tier;
    return (
      <View style={[s.screen, s.center]}>
        {notes.online && !billing.failed ? (
          <ActivityIndicator color={theme.colors.accentText} />
        ) : (
          <>
            {tier ? <Text style={s.title}>{tier === "scribe" ? "Scribe" : "Draft (free)"}</Text> : null}
            <Text style={s.muted}>{notes.online ? "Billing details aren't available right now. Try again later." : "Billing details show here once you're online."}</Text>
          </>
        )}
      </View>
    );
  }

  const m = planModel(status, platform, packageName);
  // Restore is offered whenever the store is usable here (Apple requires it),
  // but not to someone whose plan is from somewhere else.
  const showRestore = billing.storeReady && status.iap && (status.tier === "draft" || status.owner === "app_store" || status.owner === "play_store");

  const doRestore = async () => {
    if (!auth.activeId || restoring) return;
    setRestoring(true);
    const r = await restore(auth.activeId);
    if (!r.ok) {
      setRestoring(false);
      if (r.message) showAlert("Couldn't restore", r.message);
      return;
    }
    const synced = await billing.sync();
    setRestoring(false);
    if (!synced.ok) {
      showAlert("Couldn't restore", synced.error);
      return;
    }
    const msg = restoreMessage(synced.status);
    if (synced.status.tier === "scribe") haptics.success();
    showAlert(msg.title, msg.message);
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <View style={s.hero}>
        <View style={[s.badge, status.tier === "scribe" ? s.badgeScribe : null]}>
          <IconSparkles size={22} color={status.tier === "scribe" ? theme.colors.accentOnFill : theme.colors.ink3} strokeWidth={1.8} />
        </View>
        <Text style={s.title} testID="plan-title">
          {m.title}
        </Text>
        {m.lines.map((l) => (
          <Text key={l} style={s.line}>
            {l}
          </Text>
        ))}
      </View>

      {m.warning ? (
        <View style={s.warn}>
          <IconAlertTriangle size={18} color={theme.colors.warn} />
          <Text style={s.warnText}>{m.warning}</Text>
        </View>
      ) : null}

      {/* Only where this build can sell it: no store key (iOS until RevenueCat's iOS app exists) means no Get Scribe. */}
      {m.showUpgrade && billing.canUpsell ? (
        <Section title="Upgrade">
          <Row icon={IconSparkles} label="Get Scribe" detail="Unlimited notebooks, live collaboration, longer history" onPress={() => router.push("/scribe")} last testID="plan-get-scribe" />
        </Section>
      ) : null}

      {m.manageLabel || m.otherPlatformNote || showRestore ? (
        <Section title="Subscription" footer={m.manage.kind !== "none" ? "Cancelling keeps Scribe until the end of the period you've paid for." : undefined}>
          {m.manageLabel ? <Row icon={IconCreditCard} label={m.manageLabel} detail="Change plan or cancel" onPress={() => void openManage(m.manage)} last={!m.otherPlatformNote && !showRestore} /> : null}
          {m.otherPlatformNote ? <Row icon={IconExternalLink} label="Manage on your other device" detail={m.otherPlatformNote} last={!showRestore} /> : null}
          {showRestore ? (
            <Row icon={IconRefresh} label={restoring ? "Restoring…" : "Restore purchases"} detail={`Scribe bought with this ${platform === "ios" ? "Apple Account" : "Google account"}`} onPress={restoring ? undefined : () => void doRestore()} last />
          ) : null}
        </Section>
      ) : null}

      {status.tier === "scribe" && status.plan.periodEnd && status.owner !== "manual" ? (
        <Section title="Details">
          <Row icon={IconCalendarEvent} label={status.plan.willRenew === false ? "Ends" : "Renews"} value={new Date(status.plan.periodEnd).toLocaleDateString()} last />
        </Section>
      ) : null}
    </ScrollView>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    center: { alignItems: "center", justifyContent: "center", padding: space.xl },
    muted: { color: colors.ink4, fontSize: type.body, textAlign: "center" },
    hero: { alignItems: "center", paddingTop: space.xl, paddingHorizontal: space.xl, gap: 4 },
    badge: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.raisedSoft, alignItems: "center", justifyContent: "center", marginBottom: space.sm },
    badgeScribe: { backgroundColor: colors.accentFill },
    title: { color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    line: { color: colors.ink3, fontSize: type.meta + 1, textAlign: "center" },
    warn: {
      flexDirection: "row",
      gap: space.sm,
      alignItems: "flex-start",
      marginHorizontal: space.lg,
      marginTop: space.lg,
      padding: space.md,
      borderRadius: radius.md,
      backgroundColor: colors.warnTint,
    },
    warnText: { flex: 1, color: colors.ink2, fontSize: type.meta + 1 },
  });
