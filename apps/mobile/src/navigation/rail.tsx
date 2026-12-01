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
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export type PanelId = "notes" | "notebooks" | "shared";

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

// Icons only. The name is the accessibility label (screen readers read it),
// and a long-press shows it next to the button.
function RailButton({
  icon: I,
  label,
  active,
  onPress,
  onShowName,
}: {
  icon: Icon;
  label: string;
  active?: boolean;
  onPress: () => void;
  onShowName: (label: string, y: number) => void;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const y = useRef(0);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={() => {
        void Haptics.selectionAsync().catch(() => {});
        onShowName(label, y.current);
      }}
      onLayout={(e) => {
        // Relative to its group; the group adds its own offset (see Group).
        y.current = e.nativeEvent.layout.y + e.nativeEvent.layout.height / 2;
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      style={({ pressed }) => [s.btn, active && s.btnActive, pressed && s.btnPressed]}
    >
      <I size={24} strokeWidth={1.8} color={active ? theme.colors.accentText : theme.colors.ink3} />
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
  const { activeId, activeEmail } = useAuth();
  const notes = useNotes();
  const email = activeId ? activeEmail || "Account" : null;
  // The account's sync state at a glance: a dot on the avatar while changes
  // wait to sync, a warning colour on "Sync problem". Nothing when synced.
  const syncDot = activeId && notes.status !== "synced" ? notes.status : null;
  const accountY = useRef(0);

  const account = () => {
    if (!activeId) {
      Alert.alert("Not signed in", "Your notes are saved on this phone only. Signing in is optional: it adds sync with your JustNoted account.", [
        { text: "Not now", style: "cancel" },
        { text: "Sign in", onPress: () => (onNavigate(), router.push("/sign-in")) },
      ]);
      return;
    }
    onNavigate();
    router.push("/accounts");
  };

  // Long-press name: one floating label, positioned beside the button.
  const [hint, setHint] = useState<{ label: string; y: number } | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const groupTop = useRef({ top: 0, bottom: 0 });
  const showName = (group: "top" | "bottom") => (label: string, y: number) => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
    setHint({ label, y: groupTop.current[group] + y });
    hintTimer.current = setTimeout(() => setHint(null), 1500);
  };
  useEffect(() => () => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
  }, []);

  return (
    <View style={s.rail}>
      <View style={s.group} onLayout={(e) => (groupTop.current.top = e.nativeEvent.layout.y)}>
        <RailButton icon={IconNotes} label="Notes" active={panel === "notes"} onPress={() => onPanel("notes")} onShowName={showName("top")} />
        <RailButton icon={IconNotebook} label="Notebooks" active={panel === "notebooks"} onPress={() => onPanel("notebooks")} onShowName={showName("top")} />
        <RailButton icon={IconUsers} label="Shared" active={panel === "shared"} onPress={() => onPanel("shared")} onShowName={showName("top")} />
      </View>
      <View style={s.group} onLayout={(e) => (groupTop.current.bottom = e.nativeEvent.layout.y)}>
        <RailButton icon={IconPlus} label="New note" onPress={onNewNote} onShowName={showName("bottom")} />
        <RailButton icon={IconBell} label="Notifications" onPress={() => (onNavigate(), router.push("/notifications"))} onShowName={showName("bottom")} />
        <RailButton icon={IconRoute} label="Roadmap" onPress={() => void Linking.openURL(`${env.webUrl}/roadmap`)} onShowName={showName("bottom")} />
        <RailButton icon={IconSettings} label="Settings" onPress={() => (onNavigate(), router.push("/settings"))} onShowName={showName("bottom")} />
        <Pressable
          onPress={account}
          onLongPress={() => showName("bottom")(email ?? "Guest", accountY.current)}
          onLayout={(e) => (accountY.current = e.nativeEvent.layout.y + e.nativeEvent.layout.height / 2)}
          accessibilityRole="button"
          accessibilityLabel={
            email
              ? `Account, ${email}${syncDot === "problem" ? ", sync problem" : syncDot === "waiting" ? ", changes waiting to sync" : ""}`
              : "Account (guest)"
          }
          style={s.avatarWrap}
        >
          <View style={[s.avatar, !email && s.avatarGuest]}>
            {email ? (
              <Text style={s.avatarText}>{email.slice(0, 1).toUpperCase()}</Text>
            ) : (
              <IconUser size={20} color={theme.colors.ink3} strokeWidth={1.8} />
            )}
          </View>
          {syncDot ? <View style={[s.syncDot, syncDot === "problem" ? s.syncDotProblem : null]} /> : null}
        </Pressable>
      </View>
      {hint ? (
        <View pointerEvents="none" style={[s.hint, { top: hint.y - 16 }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={s.hintText} numberOfLines={1}>
            {hint.label}
          </Text>
        </View>
      ) : null}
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
      justifyContent: "space-between",
      paddingVertical: space.md,
      overflow: "visible",
    },
    group: { gap: space.sm, alignItems: "center" },
    btn: { width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md },
    btnActive: { backgroundColor: colors.accentTint },
    btnPressed: { backgroundColor: colors.hairline },
    avatarWrap: { padding: space.xs, marginTop: space.xs },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.accentFill,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarGuest: { backgroundColor: colors.hairline },
    syncDot: {
      position: "absolute",
      right: 2,
      top: 2,
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.ink4,
      borderWidth: 2,
      borderColor: colors.raisedSoft,
    },
    syncDotProblem: { backgroundColor: colors.warn },
    avatarText: { color: colors.accentOnFill, fontSize: type.title, fontWeight: "700" },
    hint: {
      position: "absolute",
      left: 64,
      height: 32,
      justifyContent: "center",
      paddingHorizontal: space.md,
      borderRadius: radius.sm,
      backgroundColor: colors.ink,
      zIndex: 10,
      elevation: 10,
      maxWidth: 240,
    },
    hintText: { color: colors.canvas, fontSize: type.meta, fontWeight: "600" },
  });
