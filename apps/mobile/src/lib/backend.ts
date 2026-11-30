// Which backend this build talks to, for the dev badge and for keeping each
// backend's data apart on the phone. Pure (tested).
//
// The Supabase HOST decides which backend this is: localhost / LAN / emulator
// hosts are "local", supabase.justnoted.app is production. A declared backend
// (EXPO_PUBLIC_BACKEND=local from `npm run mobile:local-stack`) never overrides
// it: when the two disagree, `mismatch` is set and the badge says so, rather
// than show LOCAL while the app talks to production (which hid exactly that bug).
// Local-stack data uses its own SQLite files and SecureStore keys, so testing
// against the local stack never reads, overwrites or pushes the phone's
// production notes, guest id or session.

export type BackendKind = "local" | "production" | "other";

export interface Backend {
  kind: BackendKind;
  /** Short label for the badge. */
  label: "LOCAL" | "LAN" | "PROD" | "OTHER";
  /** The build asked for one backend (EXPO_PUBLIC_BACKEND) but its Supabase URL is another. */
  mismatch: boolean;
  supabaseHost: string;
  /** Prefix for on-device storage names ("" for production, so existing data stays where it is). */
  storagePrefix: string;
}

const PRODUCTION_HOSTS = new Set(["supabase.justnoted.app"]);

function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "10.0.2.2" ||
    /^127\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^10\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  );
}

export function describeBackend(supabaseUrl: string, declared?: string): Backend {
  let host = "";
  try {
    host = new URL(supabaseUrl).hostname;
  } catch {
    host = supabaseUrl;
  }
  // "lan" (the standalone LAN APK, scripts/build-apk.mjs) is the local stack
  // reached over Wi-Fi: same backend kind, its own label.
  const wanted = declared === "lan" ? "local" : declared;
  const mismatch = (want: BackendKind) => !!wanted && wanted !== want;
  if (isLocalHost(host)) {
    const label = declared === "lan" ? "LAN" : "LOCAL";
    return { kind: "local", label, supabaseHost: host, storagePrefix: "local-", mismatch: mismatch("local") };
  }
  if (PRODUCTION_HOSTS.has(host.toLowerCase())) {
    return { kind: "production", label: "PROD", supabaseHost: host, storagePrefix: "", mismatch: mismatch("production") };
  }
  return {
    kind: "other",
    label: "OTHER",
    supabaseHost: host,
    storagePrefix: `other-${host.replace(/[^a-z0-9]+/gi, "_").slice(0, 40)}-`,
    mismatch: mismatch("other"),
  };
}
