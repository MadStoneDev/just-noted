// Settings › About: the version, the website's legal and support pages, and
// (after seven taps on the version) the Testing menu with the commit and server.
import Constants from "expo-constants";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ABOUT_LINKS, aboutLinkUrl, commitLine, DEV_MENU_TAPS, versionLine, type AboutLink } from "@/lib/app-info";
import { crashEditorForTest } from "@/editor/recovery";
import { env } from "@/lib/env";
import { crashForTest, sendTestError, sentryEnabled } from "@/lib/sentry";
import { engineInfo } from "@/speak/recogniser";
import { useSpeakNoteOn } from "@/speak/speak-switch";
import { showAlert } from "@/components/dialog";
import * as haptics from "@/lib/haptics";
import { Row, Section } from "@/components/settings-rows";
import {
  IconBug,
  IconGavel,
  IconInfoCircle,
  IconLicense,
  IconLifebuoy,
  IconMicrophone,
  IconServer,
  IconShieldLock,
  IconVibration,
} from "@/components/icons";
import { useTheme, type Theme } from "@/theme";

const LINK_ICONS: Record<AboutLink["key"], typeof IconGavel> = {
  privacy: IconShieldLock,
  terms: IconGavel,
  support: IconLifebuoy,
  licences: IconLicense,
};

export default function About() {
  const theme = useTheme();
  const s = styles(theme);
  const extra = Constants.expoConfig?.extra as { build?: number; commit?: string | null } | undefined;
  const [taps, setTaps] = useState(0);
  const [hapticInfo, setHapticInfo] = useState("");
  const [sentryInfo, setSentryInfo] = useState("");
  const devMenu = __DEV__ || taps >= DEV_MENU_TAPS;
  const speakOn = useSpeakNoteOn();
  const [speech, setSpeech] = useState("");
  const showSpeech = devMenu && speakOn;
  useEffect(() => {
    if (showSpeech) void engineInfo().then(setSpeech, () => setSpeech("Couldn't tell"));
  }, [showSpeech]);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <Pressable
        style={s.hero}
        onPress={devMenu ? undefined : () => setTaps((t) => t + 1)}
        accessibilityRole="text"
        testID="about-version"
      >
        <Text style={s.appName}>JustNoted</Text>
        <Text style={s.version}>{versionLine({ version: Constants.expoConfig?.version, build: extra?.build })}</Text>
      </Pressable>

      <Section title="Legal & support">
        {ABOUT_LINKS.map((link, i) => {
          const url = aboutLinkUrl(env.webUrl, link);
          const route = link.route;
          return (
            <Row
              key={link.key}
              icon={LINK_ICONS[link.key]}
              label={link.label}
              detail={url || route ? link.detail : "Coming soon"}
              disabled={!url && !route}
              onPress={route ? () => router.push(route) : url ? () => void Linking.openURL(url).catch(() => {}) : undefined}
              testID={`about-${link.key}`}
              last={i === ABOUT_LINKS.length - 1}
            />
          );
        })}
      </Section>

      {devMenu ? (
        <Section title="Testing">
          <Row icon={IconInfoCircle} label={commitLine(extra?.commit)} />
          <Row icon={IconServer} label="Server" detail={env.apiUrl} />
          {speakOn ? <Row icon={IconMicrophone} label="Speak a note: speech engine" detail={speech || "Checking…"} testID="testing-speech-engine" /> : null}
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
              router.dismissAll();
            }}
          />
          <Row
            icon={IconBug}
            label="Send a test error to Sentry"
            detail={
              !sentryEnabled
                ? "Crash reporting is off in this build (no EXPO_PUBLIC_SENTRY_DSN)."
                : sentryInfo || "Reports a handled error with this version and build. It shows in Sentry within a minute."
            }
            disabled={!sentryEnabled}
            onPress={() => {
              const id = sendTestError();
              setSentryInfo(id ? `Sent: event ${id.slice(0, 8)}` : "Not sent");
            }}
            testID="testing-sentry-error"
          />
          <Row
            icon={IconBug}
            label="Crash the app (test crash)"
            danger
            detail={sentryEnabled ? "Closes the app with a native crash. Open it again: the crash report is sent then." : "Crash reporting is off in this build."}
            disabled={!sentryEnabled}
            onPress={() =>
              showAlert("Crash the app?", "JustNoted closes straight away. Your notes are saved. Open it again to send the report.", [
                { text: "Cancel", style: "cancel" },
                { text: "Crash", style: "destructive", onPress: crashForTest },
              ])
            }
            last
            testID="testing-sentry-crash"
          />
        </Section>
      ) : null}
      <View style={{ height: 1 }} />
    </ScrollView>
  );
}

const styles = ({ colors, space, type }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    hero: { alignItems: "center", paddingTop: space.xl, paddingBottom: space.sm },
    appName: { color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    version: { color: colors.ink3, fontSize: type.meta, marginTop: 4 },
  });
