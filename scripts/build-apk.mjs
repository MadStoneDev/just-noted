// Standalone Android APK, built locally in WSL with Gradle: no EAS cloud, no
// Metro, no cable. The JS bundle is embedded and the APK is signed with the
// local release keystore.
//
//   npm run mobile:apk:lan    the local stack on this PC over Wi-Fi
//                             (http://<LAN IP>:3050 API, :54321 Supabase;
//                             Turnstile test key; package app.justnoted.lan)
//   npm run mobile:apk:prod   production: the standalone app. Works with no
//                             PC, network or server; sign-in (optional) syncs
//                             through https://justnoted.app/api/v1 once deployed
//
// Options: LAN_IP=192.168.x.y to pick the address yourself; APK_ABIS=arm64-v8a
// for a smaller APK with only the architecture current phones use.
//
// Output: apps/mobile/build/apk/JustNoted-<variant>-<version>.apk
// Keystore: ~/.justnoted/keystore/ (created on first run; back it up).
//
// The EXPO_PUBLIC_* values are passed explicitly with EXPO_NO_DOTENV=1, so
// apps/mobile/.env.local can't override them (see mobile-local-stack.mjs).
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { localStackEnv, ROOT } from "./local-stack-env.mjs";

const variant = process.argv[2];
if (variant !== "lan" && variant !== "prod") {
  console.error("usage: node scripts/build-apk.mjs lan|prod");
  process.exit(2);
}
const MOBILE = path.join(ROOT, "apps/mobile");
const OUT_DIR = path.join(MOBILE, "build/apk");
const KEY_DIR = path.join(os.homedir(), ".justnoted/keystore");
const KEYSTORE = path.join(KEY_DIR, "justnoted-release.jks");
const KEY_PROPS = path.join(KEY_DIR, "keystore.properties");
const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
const log = (m) => console.log(`[apk:${variant}] ${m}`);
const fail = (m) => {
  console.error(`[apk:${variant}] ${m}`);
  process.exit(1);
};

// ── 1. The backend the APK will talk to ─────────────────────────────────────

/** This PC's LAN address. WSL in mirrored networking mode sees Windows' adapters. */
export function pickLanIp(ifaces = os.networkInterfaces()) {
  const all = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      if (/^(127\.|169\.254\.|10\.255\.)/.test(a.address)) continue; // loopback, link-local, WSL's own
      if (/^(docker|br-|veth|virbr)/.test(name)) continue;
      all.push({ name, address: a.address });
    }
  }
  const rank = (ip) => (/^192\.168\./.test(ip) ? 0 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : /^10\./.test(ip) ? 2 : 3);
  all.sort((a, b) => rank(a.address) - rank(b.address));
  return { best: all[0]?.address ?? null, all };
}

function lanEnv() {
  const stack = localStackEnv();
  const { best, all } = pickLanIp();
  const ip = process.env.LAN_IP || best;
  if (!ip) fail("couldn't find this PC's LAN IP. Set it: LAN_IP=192.168.x.y npm run mobile:apk:lan");
  log(`LAN IP ${ip}${process.env.LAN_IP ? " (from LAN_IP)" : ` (detected; candidates: ${all.map((c) => `${c.address} on ${c.name}`).join(", ")})`}`);
  const port = new URL(stack.NEXT_PUBLIC_SUPABASE_URL).port || "54321";
  return {
    APP_VARIANT: "lan",
    EXPO_PUBLIC_BACKEND: "lan",
    EXPO_PUBLIC_SUPABASE_URL: `http://${ip}:${port}`,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: stack.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    EXPO_PUBLIC_API_URL: `http://${ip}:3050`,
    EXPO_PUBLIC_TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY,
    EXPO_PUBLIC_TURNSTILE_BASE_URL: "https://justnoted.app",
  };
}

async function prodEnv() {
  // Production values come from apps/mobile/.env.local (`eas env:pull`), read
  // explicitly here; nothing else.
  const file = path.join(MOBILE, ".env.local");
  const e = fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file, "utf8")) : {};
  for (const k of ["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_ANON_KEY", "EXPO_PUBLIC_TURNSTILE_SITE_KEY"]) {
    if (!e[k]) fail(`${k} is missing from apps/mobile/.env.local (eas env:pull --environment production)`);
  }
  if (!/supabase\.justnoted\.app/.test(e.EXPO_PUBLIC_SUPABASE_URL)) {
    fail(`apps/mobile/.env.local's Supabase URL (${e.EXPO_PUBLIC_SUPABASE_URL}) isn't production`);
  }
  const api = (e.EXPO_PUBLIC_API_URL || "https://justnoted.app").replace(/\/+$/, "");
  // Sign-in and sync go through /api/v1, which production only has once this
  // branch is deployed. The app is standalone (PLAN.md §4): without it, local
  // notes work fully, signing in works, and the account's changes wait queued.
  // So this only reports where things stand.
  try {
    const r = await fetch(`${api}/api/v1/notes`, { signal: AbortSignal.timeout(10_000) });
    if (r.status === 401) log(`${api}/api/v1 is live: signed-in sync will work.`);
    else log(`NOTE: ${api}/api/v1 isn't deployed yet (GET /api/v1/notes → ${r.status}). The APK works fully offline; signed-in changes stay queued on the phone until it is.`);
  } catch (err) {
    log(`NOTE: couldn't reach ${api} (${err.message}). Building anyway; the app doesn't need it to run.`);
  }
  return {
    APP_VARIANT: "prod",
    EXPO_PUBLIC_BACKEND: "production",
    EXPO_PUBLIC_SUPABASE_URL: e.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: e.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    EXPO_PUBLIC_API_URL: api,
    EXPO_PUBLIC_TURNSTILE_SITE_KEY: e.EXPO_PUBLIC_TURNSTILE_SITE_KEY,
    EXPO_PUBLIC_TURNSTILE_BASE_URL: e.EXPO_PUBLIC_TURNSTILE_BASE_URL || "https://justnoted.app",
  };
}

// ── 2. The release keystore (outside the repo) ──────────────────────────────

function keystore() {
  if (!fs.existsSync(KEYSTORE)) {
    fs.mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
    const password = crypto.randomBytes(24).toString("base64url");
    log(`creating the release keystore: ${KEYSTORE}`);
    execFileSync(
      "keytool",
      [
        "-genkeypair", "-v", "-keystore", KEYSTORE, "-alias", "justnoted", "-keyalg", "RSA", "-keysize", "4096",
        "-validity", "10000", "-storepass", password, "-keypass", password, "-dname", "CN=JustNoted, O=JustNoted, C=AU",
      ],
      { stdio: "pipe" },
    );
    fs.writeFileSync(
      KEY_PROPS,
      `# JustNoted local release keystore. Back up this folder (keystore + this file) somewhere safe.\n` +
        `storeFile=${KEYSTORE}\nstorePassword=${password}\nkeyAlias=justnoted\nkeyPassword=${password}\n`,
      { mode: 0o600 },
    );
    fs.chmodSync(KEYSTORE, 0o600);
    log("NEW KEYSTORE: back up ~/.justnoted/keystore/ (both files). Updates to an installed APK must be signed with the same key.");
  }
  const p = dotenv.parse(fs.readFileSync(KEY_PROPS, "utf8"));
  return [
    `-PJN_RELEASE_STORE_FILE=${p.storeFile}`,
    `-PJN_RELEASE_STORE_PASSWORD=${p.storePassword}`,
    `-PJN_RELEASE_KEY_ALIAS=${p.keyAlias}`,
    `-PJN_RELEASE_KEY_PASSWORD=${p.keyPassword}`,
  ];
}

// ── 3. Build ────────────────────────────────────────────────────────────────

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.status !== 0) fail(`${cmd} ${args.slice(0, 3).join(" ")} … failed (exit ${r.status})`);
}

const backend = variant === "lan" ? lanEnv() : await prodEnv();
const signing = keystore();
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("EXPO_PUBLIC_")));
Object.assign(env, backend, { EXPO_NO_DOTENV: "1", NODE_ENV: "production", EXPO_NO_GIT_STATUS: "1" });
log(`API ${backend.EXPO_PUBLIC_API_URL} · Supabase ${backend.EXPO_PUBLIC_SUPABASE_URL}`);

// The editor bundle, then android/ for this variant (package name, plugins).
run("npm", ["run", "build", "-w", "@justnoted/editor-web"], { cwd: ROOT });
run("npx", ["expo", "prebuild", "-p", "android", "--clean", "--no-install"], { cwd: MOBILE, env });
try {
  // All four CPU architectures by default (~110 MB). APK_ABIS=arm64-v8a builds
  // just what current phones use: much smaller and faster to build.
  const abis = process.env.APK_ABIS ? [`-PreactNativeArchitectures=${process.env.APK_ABIS}`] : [];
  run("./gradlew", ["assembleRelease", ...abis, ...signing], { cwd: path.join(MOBILE, "android"), env });
  const version = JSON.parse(fs.readFileSync(path.join(MOBILE, "app.json"), "utf8")).expo.version;
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const out = path.join(OUT_DIR, `JustNoted-${variant}-${version}.apk`);
  fs.copyFileSync(path.join(MOBILE, "android/app/build/outputs/apk/release/app-release.apk"), out);
  log(`APK: ${out}`);
  log(`Windows path: \\\\wsl.localhost\\${process.env.WSL_DISTRO_NAME || "Ubuntu"}${out.replace(/\//g, "\\")}`);
} finally {
  // Put android/ back to the dev build's config, so `npm run mobile:android`
  // keeps building the dev client (app.justnoted).
  log("restoring android/ for the dev build");
  const devEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("EXPO_PUBLIC_") && k !== "APP_VARIANT"));
  devEnv.EXPO_NO_GIT_STATUS = "1";
  spawnSync("npx", ["expo", "prebuild", "-p", "android", "--clean", "--no-install"], { cwd: MOBILE, env: devEnv, stdio: "inherit" });
}
