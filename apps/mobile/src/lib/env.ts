// Build-time config. EXPO_PUBLIC_* values are inlined into the JS bundle, so
// only public values belong here (the same ones the website ships to every
// browser). Never put a service-role key or any other secret in one.
//
// Local dev: apps/mobile/.env.local. EAS builds: `eas env:push` / `eas env:set` (see README).
// Expo only inlines `process.env.EXPO_PUBLIC_X` written out literally, so each
// one is read by name.

import { describeBackend } from "./backend";

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing ${name}. Set it in apps/mobile/.env.local or in the EAS environment.`);
  }
  return value;
}

export const env = {
  supabaseUrl: required("EXPO_PUBLIC_SUPABASE_URL", process.env.EXPO_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: required("EXPO_PUBLIC_SUPABASE_ANON_KEY", process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY),
  /** Cloudflare Turnstile site key. Supabase captcha protection is on, so OTP needs a token. */
  turnstileSiteKey: process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY ?? "",
  /**
   * The origin the Turnstile widget is loaded under. It must be a hostname the
   * site key allows in the Cloudflare dashboard (the website's own domain is).
   */
  turnstileBaseUrl: process.env.EXPO_PUBLIC_TURNSTILE_BASE_URL || "https://justnoted.app",
  /** The web app that serves /api/v1 (note saves, guest notes). No trailing slash. */
  apiUrl: (process.env.EXPO_PUBLIC_API_URL || "https://justnoted.app").replace(/\/+$/, ""),
  /** The website, for pages the app links to (roadmap). */
  webUrl: "https://justnoted.app",
  /**
   * RevenueCat public SDK keys (in-app purchase of Scribe, milestone f). Public
   * by design (RevenueCat's "public app-specific API key"), like the anon key.
   * Without one, purchases are unavailable in this build.
   */
  revenueCatIosKey: process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? "",
  revenueCatAndroidKey: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ?? "",
  /** Sentry crash reporting (a public DSN, like the website's). Empty = off. */
  sentryDsn: process.env.EXPO_PUBLIC_SENTRY_DSN ?? "",
};

/** Which backend this is (badge, storage separation). See backend.ts. */
export const backend = describeBackend(env.supabaseUrl, process.env.EXPO_PUBLIC_BACKEND);

if (__DEV__) {
  console.log(`[env] backend=${backend.label} supabase=${env.supabaseUrl} api=${env.apiUrl}`);
  if (backend.mismatch) {
    console.warn(
      `[env] MISMATCH: this build asked for EXPO_PUBLIC_BACKEND=${process.env.EXPO_PUBLIC_BACKEND} but its Supabase URL is ${env.supabaseUrl}. A .env file is overriding the values Metro was started with.`,
    );
  }
}
