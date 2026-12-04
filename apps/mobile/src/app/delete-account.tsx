// Settings › Account › Delete account (store requirement). The web's rules:
// scheduled for deletion in 30 days (restore by signing in before then), any
// website subscription cancelled now, the typed email to confirm. A plan bought
// in a store isn't cancelled by deleting the account: said plainly first, with
// the way to cancel it. Afterwards the account is signed out and its notes are
// removed from this phone.
import Constants from "expo-constants";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useBilling } from "@/billing/billing-provider";
import { planModel } from "@/billing/billing-rules";
import { openManage } from "@/billing/purchases";
import { showAlert } from "@/components/dialog";
import { useAuth } from "@/lib/auth";
import { confirmMatches, DELETE_PAGE_PATH, GRACE_DAYS, purgeDateText, storeWarning } from "@/lib/account-deletion";
import { env } from "@/lib/env";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

const platform = Platform.OS === "ios" ? "ios" : "android";
const packageName =
  (Platform.OS === "ios" ? Constants.expoConfig?.ios?.bundleIdentifier : Constants.expoConfig?.android?.package) ?? "com.madstonedev.justnoted";

export default function DeleteAccount() {
  const auth = useAuth();
  const notes = useNotes();
  const billing = useBilling();
  const theme = useTheme();
  const s = styles(theme);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const id = auth.activeId;
  const email = auth.activeEmail;

  useEffect(() => {
    if (notes.online) void billing.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!id) {
    return (
      <View style={[s.screen, s.center]}>
        <Text style={s.body}>Sign in to the account you want to delete.</Text>
      </View>
    );
  }

  const warning = storeWarning(billing.status, platform);
  const manage = billing.status ? planModel(billing.status, platform, packageName).manage : { kind: "none" as const };
  const ok = confirmMatches(confirm, email);

  const submit = async () => {
    if (!ok || busy) return;
    if (!notes.online) {
      showAlert("You're offline", "Deleting your account needs a connection.");
      return;
    }
    setBusy(true);
    const r = await accountApi(id).me.deletion.request(confirm.trim());
    setBusy(false);
    if (!r.ok) {
      showAlert("Not deleted", r.status === 0 ? "Deleting your account needs a connection." : r.error || "Couldn't schedule the deletion. Please try again.");
      return;
    }
    const when = purgeDateText(r.purgeAt);
    await auth.endSession(id);
    notes.discardParked(id);
    router.dismissAll();
    showAlert(
      "Account scheduled for deletion",
      `${email ?? "Your account"} and everything in it will be permanently deleted${when ? ` on ${when}` : ` in ${GRACE_DAYS} days`}. It's signed out and removed from this phone. To keep it, sign in again before then and choose Restore.`,
    );
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Text style={s.heading}>Delete your account</Text>
      <Text style={s.body}>
        This schedules {email ? <Text style={s.strong}>{email}</Text> : "your account"} for deletion in {GRACE_DAYS} days. Your notes, notebooks, tags, shared notes and chat
        messages are then permanently deleted. Until then you can restore it by signing in.
      </Text>
      <Text style={s.body}>A subscription bought on the JustNoted website is cancelled now and isn't restored.</Text>
      {billing.status === null && notes.online ? <ActivityIndicator color={theme.colors.accentText} /> : null}
      {warning ? (
        <View style={s.warning} testID="delete-store-warning">
          <Text style={s.warningText}>{warning.text}</Text>
          {warning.manageHere && manage.kind !== "none" ? (
            <Pressable onPress={() => void openManage(manage)} accessibilityRole="button" style={s.secondaryBtn}>
              <Text style={s.secondaryText}>{platform === "ios" ? "Manage in the App Store" : "Manage in Google Play"}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <Text style={s.label}>Type {email ?? "your account email"} to confirm</Text>
      <TextInput
        value={confirm}
        onChangeText={setConfirm}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        placeholder="your email"
        placeholderTextColor={theme.colors.ink5}
        style={s.input}
        accessibilityLabel="Your account email"
        testID="delete-confirm-input"
      />
      <Pressable
        onPress={() => void submit()}
        disabled={!ok || busy}
        accessibilityRole="button"
        accessibilityState={{ disabled: !ok || busy }}
        style={[s.dangerBtn, (!ok || busy) && { opacity: 0.4 }]}
        testID="delete-account-confirm"
      >
        <Text style={s.dangerText}>{busy ? "Scheduling…" : "Delete my account"}</Text>
      </Pressable>
      <Text style={s.meta}>
        Can't use the app? Ask for deletion on the website:{" "}
        <Text style={s.link} onPress={() => void Linking.openURL(`${env.webUrl.replace(/\/+$/, "")}${DELETE_PAGE_PATH}`).catch(() => {})}>
          {`${env.webUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}${DELETE_PAGE_PATH}`}
        </Text>
      </Text>
    </ScrollView>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    center: { alignItems: "center", justifyContent: "center", padding: space.xl },
    content: { padding: space.lg, gap: space.md, paddingBottom: 48 },
    heading: { color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    body: { color: colors.ink2, fontSize: type.body, lineHeight: 22 },
    strong: { fontWeight: "700", color: colors.ink },
    label: { color: colors.ink3, fontSize: type.meta, marginTop: space.sm },
    meta: { color: colors.ink4, fontSize: type.meta, lineHeight: 18, marginTop: space.md },
    link: { color: colors.accentText, textDecorationLine: "underline" },
    input: {
      color: colors.ink,
      fontSize: type.body,
      backgroundColor: colors.raised,
      borderColor: colors.hairline,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
    warning: { backgroundColor: colors.dangerTint, borderColor: colors.dangerTintBorder, borderWidth: 1, borderRadius: radius.md, padding: space.md, gap: space.sm },
    warningText: { color: colors.dangerStrong, fontSize: type.meta, lineHeight: 19 },
    secondaryBtn: { alignSelf: "flex-start", borderColor: colors.dangerStrong, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 6 },
    secondaryText: { color: colors.dangerStrong, fontSize: type.meta, fontWeight: "600" },
    dangerBtn: { backgroundColor: colors.dangerStrong, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center", marginTop: space.sm },
    dangerText: { color: "#fff", fontSize: type.body, fontWeight: "700" },
  });
