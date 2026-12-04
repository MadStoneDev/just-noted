// Sentry in the app: what each report carries. Pure, so tested.
// The release names the app, version and build ("com.madstonedev.justnoted@0.5.2+8"),
// as Sentry's React Native SDK expects; dist is the build number.

export function appRelease(bundleId: string, version: string | null | undefined, build: number | string | null | undefined): string {
  return `${bundleId}@${version || "0.0.0"}+${build ?? 0}`;
}

export function appSentryOptions(input: {
  dsn: string;
  bundleId: string;
  version?: string | null;
  build?: number | string | null;
  variant?: string | null;
  commit?: string | null;
  dev: boolean;
}) {
  return {
    dsn: input.dsn,
    release: appRelease(input.bundleId, input.version, input.build),
    dist: String(input.build ?? 0),
    environment: input.dev ? "development" : input.variant === "lan" ? "lan" : "production",
    // No personal data: no user id, email or IP (docs/mobile/store-privacy.md).
    sendDefaultPii: false,
    tracesSampleRate: 0,
    enableAutoSessionTracking: true,
    initialScope: { tags: { version: input.version || "?", build: String(input.build ?? "?"), commit: input.commit || "unknown" } },
  };
}
