// The Scribe purchase screen (milestone f, docs/mobile/PLAN.md §5): monthly or
// yearly at the store's own prices, Subscribe, Restore purchases, and the
// auto-renewal terms. Opened only when the server says this account may buy
// here (GET /api/v1/billing/status); guests sign in first; anyone with Scribe
// from any source sees that they have it, never a buy button.
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useBilling } from "@/billing/billing-provider";
import { paywallMode, perInterval, renewalTerms, restoreMessage, SCRIBE_FEATURES, yearlySaving } from "@/billing/billing-rules";
import { buy, loadOptions, restore, type StoreOption } from "@/billing/purchases";
import { showAlert } from "@/components/dialog";
import { IconCheck, IconSparkles } from "@/components/icons";
import { ABOUT_LINKS, aboutLinkUrl } from "@/lib/app-info";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import * as haptics from "@/lib/haptics";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

const platform = Platform.OS === "ios" ? "ios" : "android";
// Apple's standard licence agreement, until JustNoted has its own terms page.
const APPLE_EULA = "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";

export default function ScribeScreen() {
  const auth = useAuth();
  const notes = useNotes();
  const billing = useBilling();
  const theme = useTheme();
  const s = styles(theme);
  const [options, setOptions] = useState<StoreOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<"month" | "year">("year");
  const [busy, setBusy] = useState<null | "buy" | "restore">(null);

  const mode = paywallMode({ signedIn: !!auth.activeId, online: notes.online, status: billing.status, storeReady: billing.storeReady });

  useEffect(() => {
    if (auth.activeId && notes.online) void billing.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.activeId]);

  useEffect(() => {
    if (mode !== "buy" || options) return;
    loadOptions()
      .then((o) => {
        setOptions(o);
        if (!o.length) setLoadError("Scribe isn't available to buy right now. Try again later.");
        else if (!o.some((x) => x.interval === "year")) setChosen("month");
      })
      .catch(() => setLoadError("Couldn't reach the store. Check your connection and try again."));
  }, [mode, options]);

  const afterStore = async (kind: "buy" | "restore") => {
    const synced = await billing.sync();
    if (!synced.ok) {
      // The store took it; the server will catch up from RevenueCat's webhook.
      showAlert(
        kind === "buy" ? "Purchase complete" : "Couldn't restore",
        kind === "buy" ? "Scribe will switch on in a moment. If it doesn't, tap Restore purchases in Settings › Plan." : synced.error,
      );
      return;
    }
    if (kind === "buy" && synced.status.tier === "scribe") {
      haptics.success();
      showAlert("Welcome to Scribe", "Scribe is on for this account, here and on the web.", [{ text: "Done", onPress: () => router.back() }]);
      return;
    }
    const msg = restoreMessage(synced.status);
    if (synced.status.tier === "scribe") haptics.success();
    showAlert(msg.title, msg.message, synced.status.tier === "scribe" ? [{ text: "Done", onPress: () => router.back() }] : undefined);
  };

  const subscribe = async () => {
    const opt = options?.find((o) => o.interval === chosen);
    if (!opt || !auth.activeId || busy) return;
    // Check the guard once more right before paying (another device may have bought).
    const fresh = await billing.refresh();
    if (fresh && !fresh.canPurchase) return;
    setBusy("buy");
    const r = await buy(auth.activeId, opt);
    if (!r.ok) {
      setBusy(null);
      if (r.message) showAlert("Purchase didn't go through", r.message);
      return;
    }
    await afterStore("buy");
    setBusy(null);
  };

  const doRestore = async () => {
    if (!auth.activeId || busy) return;
    setBusy("restore");
    const r = await restore(auth.activeId);
    if (!r.ok) {
      setBusy(null);
      if (r.message) showAlert("Couldn't restore", r.message);
      return;
    }
    await afterStore("restore");
    setBusy(null);
  };

  const monthly = options?.find((o) => o.interval === "month");
  const yearly = options?.find((o) => o.interval === "year");
  const saving = yearlySaving(monthly?.price, yearly?.price);
  const privacy = aboutLinkUrl(env.webUrl, ABOUT_LINKS.find((l) => l.key === "privacy")!);
  const terms = aboutLinkUrl(env.webUrl, ABOUT_LINKS.find((l) => l.key === "terms")!) ?? (platform === "ios" ? APPLE_EULA : null);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <View style={s.hero}>
        <View style={s.badge}>
          <IconSparkles size={26} color={theme.colors.accentOnFill} strokeWidth={1.8} />
        </View>
        <Text style={s.title}>Scribe</Text>
        <Text style={s.subtitle}>For notes you work on with other people.</Text>
      </View>

      <View style={s.features}>
        {SCRIBE_FEATURES.map((f) => (
          <View key={f} style={s.feature}>
            <IconCheck size={18} color={theme.colors.accentText} />
            <Text style={s.featureText}>{f}</Text>
          </View>
        ))}
      </View>

      {mode === "sign_in" ? (
        <Message s={s} text="Sign in to get Scribe. It belongs to your JustNoted account, so it works here and on the web." action={{ label: "Sign in", onPress: () => router.push("/sign-in") }} />
      ) : mode === "offline" ? (
        <Message s={s} text="You're offline. Connect to the internet to get Scribe." />
      ) : mode === "loading" ? (
        <ActivityIndicator style={{ marginTop: theme.space.xl }} color={theme.colors.accentText} />
      ) : mode === "owned" ? (
        <Message s={s} text="You have Scribe on this account." action={{ label: "See your plan", onPress: () => router.replace("/plan") }} />
      ) : mode === "billing_issue" ? (
        <Message s={s} text="Your existing subscription has a payment problem. Fix it where you subscribed; there's no need to buy Scribe again." />
      ) : mode === "unavailable" ? (
        <Message s={s} text="Scribe isn't available to buy in the app right now." />
      ) : (
        <View style={s.buy}>
          {loadError ? <Text style={s.error}>{loadError}</Text> : null}
          {!options && !loadError ? <ActivityIndicator color={theme.colors.accentText} /> : null}
          {options?.map((o) => {
            const on = chosen === o.interval;
            return (
              <Pressable
                key={o.interval}
                onPress={() => setChosen(o.interval)}
                style={[s.option, on && s.optionOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                testID={`scribe-option-${o.interval}`}
              >
                <View style={[s.radio, on && s.radioOn]}>{on ? <View style={s.radioDot} /> : null}</View>
                <View style={{ flex: 1 }}>
                  <Text style={s.optionTitle}>{o.interval === "year" ? "Yearly" : "Monthly"}</Text>
                  <Text style={s.optionPrice}>
                    {o.priceString} {perInterval(o.interval)}
                  </Text>
                </View>
                {o.interval === "year" && saving ? <Text style={s.saving}>{saving}</Text> : null}
              </Pressable>
            );
          })}
          {options?.length ? (
            <Pressable
              onPress={() => void subscribe()}
              disabled={!!busy}
              style={({ pressed }) => [s.button, pressed && { opacity: 0.85 }, busy && { opacity: 0.5 }]}
              accessibilityRole="button"
              testID="scribe-subscribe"
            >
              {busy === "buy" ? <ActivityIndicator color={theme.colors.accentOnFill} /> : <Text style={s.buttonText}>Subscribe</Text>}
            </Pressable>
          ) : null}
          <Text style={s.terms}>{renewalTerms(platform)}</Text>
        </View>
      )}

      {mode === "buy" || mode === "unavailable" ? (
        <View style={s.links}>
          {mode === "buy" ? (
            <Pressable onPress={() => void doRestore()} disabled={!!busy} accessibilityRole="button" testID="scribe-restore">
              <Text style={s.link}>{busy === "restore" ? "Restoring…" : "Restore purchases"}</Text>
            </Pressable>
          ) : null}
          {terms ? (
            <Pressable onPress={() => void Linking.openURL(terms).catch(() => {})} accessibilityRole="link">
              <Text style={s.link}>Terms of use</Text>
            </Pressable>
          ) : null}
          {privacy ? (
            <Pressable onPress={() => void Linking.openURL(privacy).catch(() => {})} accessibilityRole="link">
              <Text style={s.link}>Privacy policy</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

function Message({ s, text, action }: { s: ReturnType<typeof styles>; text: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={s.message}>
      <Text style={s.messageText}>{text}</Text>
      {action ? (
        <Pressable onPress={action.onPress} style={({ pressed }) => [s.button, pressed && { opacity: 0.85 }]} accessibilityRole="button">
          <Text style={s.buttonText}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    hero: { alignItems: "center", paddingTop: space.xl, paddingHorizontal: space.xl, gap: 4 },
    badge: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.accentFill, alignItems: "center", justifyContent: "center", marginBottom: space.sm },
    title: { color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    subtitle: { color: colors.ink3, fontSize: type.meta + 1, textAlign: "center" },
    features: {
      marginHorizontal: space.lg,
      marginTop: space.xl,
      padding: space.lg,
      gap: space.md,
      backgroundColor: colors.raised,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    feature: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
    featureText: { flex: 1, color: colors.ink2, fontSize: type.body },
    buy: { marginHorizontal: space.lg, marginTop: space.xl, gap: space.md },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      padding: space.lg,
      borderRadius: radius.lg,
      borderWidth: 1.5,
      borderColor: colors.hairline,
      backgroundColor: colors.raised,
    },
    optionOn: { borderColor: colors.accentFill, backgroundColor: colors.accentTint },
    radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.borderControlStrong, alignItems: "center", justifyContent: "center" },
    radioOn: { borderColor: colors.accentFill },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accentFill },
    optionTitle: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
    optionPrice: { color: colors.ink3, fontSize: type.meta + 1, marginTop: 2 },
    saving: {
      color: colors.accentText,
      backgroundColor: colors.raised,
      borderColor: colors.accentTintBorder,
      borderWidth: 1,
      fontSize: type.label,
      fontWeight: "700",
      paddingHorizontal: space.sm,
      paddingVertical: 2,
      borderRadius: radius.sm,
      overflow: "hidden",
    },
    button: { backgroundColor: colors.accentFill, borderRadius: radius.md, paddingVertical: space.md + 2, alignItems: "center", marginTop: space.sm },
    buttonText: { color: colors.accentOnFill, fontSize: type.body + 1, fontWeight: "600" },
    terms: { color: colors.ink4, fontSize: type.label, lineHeight: 17, marginTop: space.sm },
    error: { color: colors.dangerStrong, fontSize: type.meta + 1, textAlign: "center" },
    links: { flexDirection: "row", justifyContent: "center", flexWrap: "wrap", gap: space.lg, marginTop: space.lg, marginHorizontal: space.lg },
    link: { color: colors.accentText, fontSize: type.meta + 1 },
    message: { marginHorizontal: space.lg, marginTop: space.xl, gap: space.md },
    messageText: { color: colors.ink3, fontSize: type.body, textAlign: "center", lineHeight: 22 },
  });
