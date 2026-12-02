// `npm run mobile:local-stack`: Metro for the dev build with the app pointed
// at the LOCAL stack, whatever apps/mobile/.env.local says:
//   Supabase  http://localhost:54321  (local Supabase; codes land in Mailpit, http://127.0.0.1:54324)
//   API       http://localhost:3050   (`npm run dev:local-stack` in another terminal)
//   Turnstile Cloudflare's always-pass TEST site key (local Supabase has captcha off)
//
// Why it can't just set the variables: Expo also loads apps/mobile/.env.local
// (production values from `eas env:pull`) for anything not set, and Metro's
// transform cache keeps src/lib/env.ts with whatever values it was last built
// with. Worse, in development Expo bundles the app's .env* files themselves
// and merges them over process.env at runtime (expo/virtual/env), so even with
// the CLI told not to load them, .env.local's production Supabase URL won.
// So this runs Expo with EXPO_NO_DOTENV=1, which (a) stops the CLI loading
// .env files and (b) makes apps/mobile/metro.config.js hide them from Metro;
// passes every EXPO_PUBLIC_* value explicitly; and starts Metro with --clear.
// The app logs `[env] backend=… supabase=…` and, in dev builds, every Auth
// request (`[auth] POST …/auth/v1/otp → 200 (via kong/…)`) to Metro.
//
// Then: `adb reverse` for Metro (8081), the API (3050) and Supabase (54321),
// so a phone on USB reaches them as localhost, and once Metro answers, opens
// the dev build on the phone with the dev-client deep link.
//
// Flags after `--` go to `expo start` (e.g. `npm run mobile:local-stack -- --port 8082`).
// MOBILE_NO_OPEN=1 skips the deep link.
import { execFile, execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { localStackEnv, ROOT } from "./local-stack-env.mjs";

const PACKAGE = "com.madstonedev.justnoted";
const SCHEME = "exp+justnoted"; // expo-dev-client: exp+<slug>
const METRO_PORT = (() => {
  const i = process.argv.indexOf("--port");
  return i > 0 ? process.argv[i + 1] : "8081";
})();
// Cloudflare's documented test key: always passes, works on any hostname.
const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";

const stack = localStackEnv();
const supabasePort = new URL(stack.NEXT_PUBLIC_SUPABASE_URL).port || "54321";

function adb(args, { quiet = false } = {}) {
  try {
    // Bounded: a wedged adb server must not stall Metro (`adb kill-server` fixes it).
    return execFileSync("adb", args, { stdio: "pipe", timeout: 15_000 }).toString().trim();
  } catch (e) {
    if (!quiet) console.warn(`[local-stack] adb ${args.join(" ")} failed: ${String(e.stderr || e.message).trim()}`);
    return null;
  }
}

const devices = (adb(["devices"], { quiet: true }) ?? "")
  .split("\n")
  .slice(1)
  .filter((l) => /\tdevice$/.test(l));
if (devices.length === 0) {
  console.warn(
    "[local-stack] no phone in `adb devices`. Attach it (usbipd, see apps/mobile/README.md), or run the adb steps from Windows adb.exe.",
  );
}
const PORTS = [METRO_PORT, "3050", supabasePort];
for (const port of PORTS) {
  if (adb(["reverse", `tcp:${port}`, `tcp:${port}`]) !== null) console.log(`[local-stack] adb reverse tcp:${port}`);
}

// Keep them: any USB reset (re-attach, cable, the phone switching USB mode)
// wipes every reverse rule. Expo re-adds its own Metro port, but not the API
// and Supabase ones, and the app then fails with "Failed to connect to
// localhost/127.0.0.1:54321". Check every few seconds and put back what's gone.
function adbAsync(args) {
  return new Promise((resolve) =>
    execFile("adb", args, { timeout: 10_000 }, (err, stdout) => resolve(err ? null : String(stdout))),
  );
}
let keeping = false;
setInterval(async () => {
  if (keeping) return;
  keeping = true;
  try {
    const list = await adbAsync(["reverse", "--list"]);
    if (list === null) return; // no device right now; try again later
    for (const port of PORTS) {
      if (!new RegExp(`tcp:${port}\\s+tcp:${port}`).test(list)) {
        if ((await adbAsync(["reverse", `tcp:${port}`, `tcp:${port}`])) !== null) {
          console.log(`[local-stack] adb reverse tcp:${port} was gone (USB reset?); restored`);
        }
      }
    }
  } finally {
    keeping = false;
  }
}, 5000).unref();

// Only what the app needs, all explicit. Inherit the shell's PATH etc., but
// drop any EXPO_PUBLIC_* the shell itself might carry.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("EXPO_PUBLIC_")));
Object.assign(env, {
  EXPO_NO_DOTENV: "1",
  EXPO_PUBLIC_BACKEND: "local",
  EXPO_PUBLIC_SUPABASE_URL: `http://localhost:${supabasePort}`,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: stack.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  EXPO_PUBLIC_API_URL: "http://localhost:3050",
  EXPO_PUBLIC_TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY,
  EXPO_PUBLIC_TURNSTILE_BASE_URL: "https://justnoted.app",
});
console.log(
  `[local-stack] app → Supabase ${env.EXPO_PUBLIC_SUPABASE_URL}, API ${env.EXPO_PUBLIC_API_URL}, Turnstile test key (no .env files read, Metro cache cleared)`,
);

const extra = process.argv.slice(2);
const child = spawn("npm", ["start", "--", "--clear", ...extra], {
  cwd: path.join(ROOT, "apps/mobile"),
  env,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));

// Open the app on the phone once Metro is up.
if (process.env.MOBILE_NO_OPEN !== "1" && devices.length > 0) {
  const metro = `http://localhost:${METRO_PORT}`;
  const deadline = Date.now() + 10 * 60_000; // the first --clear start can take a while
  (async () => {
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`${metro}/status`);
        if ((await r.text()).includes("packager-status:running")) break;
      } catch {
        // not up yet
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    const link = `${SCHEME}://expo-development-client/?url=${encodeURIComponent(metro)}`;
    const out = adb(["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", link, PACKAGE]);
    if (out !== null) console.log(`[local-stack] opened the dev build: ${link}`);
    else console.warn(`[local-stack] couldn't open the app; open it by hand, or: adb shell am start -a android.intent.action.VIEW -d "${link}" ${PACKAGE}`);
  })();
}
