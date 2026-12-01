// Every haptic in the app goes through here.
//
// Android: the system's own haptic feedback (View.performHapticFeedback, the
// same as the keyboard's key taps), tuned by the phone maker for its motor,
// and following the phone's touch-feedback setting like every other app.
// expo-haptics' impactAsync on Android is instead a raw vibration (Light: 50
// ms at amplitude 30 of 255), which many phones barely render or not at all.
// iOS: the Taptic Engine styles (impact / selection / notification).
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

const android = Platform.OS === "android";
const quiet = (p: Promise<void>) => void p.catch(() => {});

/** A light, crisp tap: ticking a task, pin / unpin, a vote, a swipe passing its threshold. */
export function tap(): void {
  quiet(android ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm) : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}

/** A selection tick: formatting-bar buttons, toggles, pickers. */
export function select(): void {
  quiet(android ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Keyboard_Tap) : Haptics.selectionAsync());
}

/** Something needs attention (a conflicted copy appeared). */
export function warn(): void {
  quiet(android ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject) : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
}

/** It worked (sync recovered, a purchase). */
export function success(): void {
  quiet(android ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm) : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}
