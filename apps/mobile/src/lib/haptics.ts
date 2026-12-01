// Every haptic in the app goes through here.
//
// Android: the vibrator directly, through the app's own module
// (modules/jn-haptics: predefined click / tick / double-click effects marked
// as touch feedback, or a short full-strength pulse on old Android). Neither
// of expo-haptics' Android paths is reliable: performAndroidHapticsAsync
// (View.performHapticFeedback on the window) can be dropped silently (seen on
// Samsung with touch vibration on), and impactAsync is a 50 ms vibration at
// amplitude 30 of 255, too faint on many phones. Without the module (Expo Go,
// an older build) the system haptic is the fallback.
// iOS: the Taptic Engine styles (impact / selection / notification).
import * as Haptics from "expo-haptics";
import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

export type HapticKind = "tap" | "select" | "warn" | "success";

interface JnHapticsNative {
  play(kind: string): string;
}

const android = Platform.OS === "android";
const native = android ? requireOptionalNativeModule<JnHapticsNative>("JnHaptics") : null;
const quiet = (p: Promise<void>) => void p.catch(() => {});

/** How the last haptic was played (Settings → Testing shows it). */
export let lastHaptic = "";

const ANDROID_FALLBACK: Record<HapticKind, Haptics.AndroidHaptics> = {
  tap: Haptics.AndroidHaptics.Confirm,
  select: Haptics.AndroidHaptics.Keyboard_Tap,
  warn: Haptics.AndroidHaptics.Reject,
  success: Haptics.AndroidHaptics.Confirm,
};

export function play(kind: HapticKind): void {
  if (android) {
    if (native) {
      try {
        lastHaptic = `vibrator: ${native.play(kind)}`;
        return;
      } catch (e) {
        lastHaptic = `vibrator failed (${e instanceof Error ? e.message : String(e)}), system haptic instead`;
      }
    } else {
      lastHaptic = "system haptic (no JustNoted haptics module in this build)";
    }
    quiet(Haptics.performAndroidHapticsAsync(ANDROID_FALLBACK[kind]));
    return;
  }
  lastHaptic = "iOS";
  switch (kind) {
    case "tap":
      return quiet(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
    case "select":
      return quiet(Haptics.selectionAsync());
    case "warn":
      return quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
    case "success":
      return quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
  }
}

/** A light, crisp tap: ticking a task, pin / unpin, a vote. */
export const tap = () => play("tap");
/** A selection tick: formatting-bar buttons, toggles, pickers. */
export const select = () => play("select");
/** Something needs attention (a conflicted copy appeared). */
export const warn = () => play("warn");
/** It worked (sync recovered, a purchase). */
export const success = () => play("success");
