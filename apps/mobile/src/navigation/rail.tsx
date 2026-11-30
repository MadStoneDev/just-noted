// The permanent rail (drawer stage 2): switch the side panel, plus
// Notifications, Roadmap, Settings, New note and the account button.
import {
  IconBell,
  IconNotebook,
  IconNotes,
  IconPlus,
  IconRoute,
  IconSettings,
  IconUser,
  IconUsers,
} from "@/components/icons";
import { router } from "expo-router";
import type { ComponentType } from "react";
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { useTheme, type Theme } from "@/theme";

export type PanelId = "notes" | "notebooks" | "shared";

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

function RailButton({ icon: I, label, active, onPress }: { icon: Icon; label: string; active?: boolean; onPress: () => void }) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      style={({ pressed }) => [s.btn, active && s.btnActive, pressed && s.btnPressed]}
    >
      <I size={22} strokeWidth={1.8} color={active ? theme.colors.accentText : theme.colors.ink3} />
      <Text style={[s.label, active && s.labelActive]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Rail({
  panel,
  onPanel,
  onNewNote,
  onNavigate,
}: {
  panel: PanelId;
  onPanel: (p: PanelId) => void;
  onNewNote: () => void;
  /** Called before leaving for another screen (closes the drawer). */
  onNavigate: () => void;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const { session, signOut } = useAuth();
  const email = session?.user.email ?? null;

  const account = () => {
    if (!session) {
      Alert.alert("You're using JustNoted as a guest", "Your notes are saved on this phone and synced with your guest key. Sign in to keep them in your account.", [
        { text: "Not now", style: "cancel" },
        { text: "Recovery key", onPress: () => (onNavigate(), router.push("/recovery")) },
        { text: "Sign in", onPress: () => (onNavigate(), router.push("/sign-in")) },
      ]);
      return;
    }
    Alert.alert(email ?? "Account", "Signed in on this phone.", [
      { text: "Close", style: "cancel" },
      { text: "Settings", onPress: () => (onNavigate(), router.push("/settings")) },
      {
        text: "Sign out",
        style: "destructive",
        onPress: () =>
          Alert.alert("Sign out?", "Notes not synced yet stay on this phone and sync when you sign in again.", [
            { text: "Cancel", style: "cancel" },
            { text: "Sign out", style: "destructive", onPress: () => void signOut() },
          ]),
      },
    ]);
  };

  return (
    <View style={s.rail}>
      <View style={s.group}>
        <RailButton icon={IconNotes} label="Notes" active={panel === "notes"} onPress={() => onPanel("notes")} />
        <RailButton icon={IconNotebook} label="Notebooks" active={panel === "notebooks"} onPress={() => onPanel("notebooks")} />
        <RailButton icon={IconUsers} label="Shared" active={panel === "shared"} onPress={() => onPanel("shared")} />
      </View>
      <View style={s.divider} />
      <View style={s.group}>
        <RailButton icon={IconPlus} label="New" onPress={onNewNote} />
        <RailButton icon={IconBell} label="Inbox" onPress={() => (onNavigate(), router.push("/notifications"))} />
        <RailButton icon={IconRoute} label="Roadmap" onPress={() => void Linking.openURL(`${env.webUrl}/roadmap`)} />
        <RailButton icon={IconSettings} label="Settings" onPress={() => (onNavigate(), router.push("/settings"))} />
      </View>
      <View style={{ flex: 1 }} />
      <Pressable onPress={account} accessibilityRole="button" accessibilityLabel={email ? `Account, ${email}` : "Account (guest)"} style={s.avatarWrap}>
        <View style={[s.avatar, !email && s.avatarGuest]}>
          {email ? (
            <Text style={s.avatarText}>{email.slice(0, 1).toUpperCase()}</Text>
          ) : (
            <IconUser size={20} color={theme.colors.ink3} strokeWidth={1.8} />
          )}
        </View>
      </Pressable>
    </View>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    rail: {
      flex: 1,
      backgroundColor: colors.raisedSoft,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: colors.hairline,
      alignItems: "center",
      paddingVertical: space.md,
    },
    group: { gap: space.xs, alignItems: "center" },
    btn: { width: 60, paddingVertical: space.sm, alignItems: "center", borderRadius: radius.md, gap: 2 },
    btnActive: { backgroundColor: colors.accentTint },
    btnPressed: { backgroundColor: colors.hairline },
    label: { fontSize: type.label, color: colors.ink4, fontWeight: "500" },
    labelActive: { color: colors.accentText },
    divider: { width: 32, height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginVertical: space.md },
    avatarWrap: { padding: space.sm },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.accentFill,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarGuest: { backgroundColor: colors.hairline },
    avatarText: { color: colors.accentOnFill, fontSize: type.title, fontWeight: "700" },
  });
