// Crash and error reporting (Sentry), on when EXPO_PUBLIC_SENTRY_DSN is set.
// Each report carries the version, build and commit (lib/sentry-rules.ts) and
// no personal data. The Testing menu (About › seven taps) can send a test
// error or crash the app on purpose.
import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { env } from "@/lib/env";
import { appSentryOptions } from "@/lib/sentry-rules";

export const sentryEnabled = !!env.sentryDsn;

export function initSentry(): void {
  if (!sentryEnabled) return;
  const extra = Constants.expoConfig?.extra as { build?: number; commit?: string | null; variant?: string } | undefined;
  const bundleId = (Platform.OS === "ios" ? Constants.expoConfig?.ios?.bundleIdentifier : Constants.expoConfig?.android?.package) ?? "com.madstonedev.justnoted";
  Sentry.init(
    appSentryOptions({
      dsn: env.sentryDsn,
      bundleId,
      version: Constants.expoConfig?.version,
      build: extra?.build,
      variant: extra?.variant,
      commit: extra?.commit,
      dev: __DEV__,
    }),
  );
}

/** Wrap the root component (error boundary, touch breadcrumbs); a no-op without a DSN. */
export function wrapRoot(C: React.ComponentType<Record<string, unknown>>): React.ComponentType<Record<string, unknown>> {
  return sentryEnabled ? Sentry.wrap(C) : C;
}

/** Testing menu: a handled error, to check reports arrive. Returns the event id. */
export function sendTestError(): string | null {
  if (!sentryEnabled) return null;
  return Sentry.captureException(new Error(`Sentry test error from the Testing menu (${new Date().toISOString()})`));
}

/** Testing menu: crash for real (native crash; the report is sent on the next launch). */
export function crashForTest(): void {
  Sentry.nativeCrash();
}
