// Sentry on the web (docs/mobile/store-privacy.md has what's sent): off unless
// a DSN is set. NEXT_PUBLIC_SENTRY_DSN is baked into the browser bundle at
// build time; the server reads SENTRY_DSN, else the public one. Each event
// carries the release "justnoted-web@<version>+<commit>" and the commit as
// the build. No personal data: no user id, email or IP (sendDefaultPii off).
// Sentry itself is loaded only when there's a DSN, so builds without one ship
// none of its code to browsers.

export const WEB_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "0.0.0";
export const WEB_BUILD = process.env.NEXT_PUBLIC_BUILD_COMMIT || "unknown";

export function sentryRelease(version = WEB_VERSION, build = WEB_BUILD): string {
  return `justnoted-web@${version}+${build}`;
}

export function clientDsn(): string {
  return process.env.NEXT_PUBLIC_SENTRY_DSN || "";
}

export function serverDsn(): string {
  return process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || "";
}

/** The options both runtimes share. */
export function sentryOptions(dsn: string) {
  return {
    dsn,
    release: sentryRelease(),
    dist: WEB_BUILD,
    environment: process.env.NODE_ENV === "production" ? "production" : "development",
    sendDefaultPii: false,
    tracesSampleRate: 0,
    initialScope: { tags: { version: WEB_VERSION, build: WEB_BUILD } },
  };
}
