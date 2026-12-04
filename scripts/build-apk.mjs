// Standalone Android APK, built locally in WSL with Gradle: no EAS cloud, no
// Metro, no cable. The JS bundle is embedded and the APK is signed with the
// local release keystore.
//
//   npm run mobile:apk:lan    the local stack on this PC over Wi-Fi
//                             (http://<LAN IP>:3050 API, :54321 Supabase;
//                             Turnstile test key; package com.madstonedev.justnoted.lan)
//   npm run mobile:apk:prod   production: the standalone app. Works with no
//                             PC, network or server; sign-in (optional) syncs
//                             through https://justnoted.app/api/v1 once deployed
//
//   npm run mobile:aab:prod   production, as an Android App Bundle (.aab) for
//                             Google Play (internal testing track and up).
//                             Same signing (the upload key; Play re-signs).
//
// Options: LAN_IP=192.168.x.y to pick the address yourself; APK_ABIS=arm64-v8a
// for a smaller APK with only the architecture current phones use.
//
// Output: apps/mobile/build/apk/JustNoted-<variant>-<version>-b<build>.apk
//         (or .aab with --aab)
// Signing: the upload key in ~/.justnoted/keystore/justnoted-release.jks (back
// it up), with its passwords as JUSTNOTED_UPLOAD_* in ~/.gradle/gradle.properties.
//
// The EXPO_PUBLIC_* values are passed explicitly with EXPO_NO_DOTENV=1, so
// apps/mobile/.env.local can't override them (see mobile-local-stack.mjs).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { localStackEnv, ROOT } from "./local-stack-env.mjs";
import { addChangelogLine, CHANGELOG, hasProdApk, localDate, nextBuildNumber, readAppVersion, versionSection } from "./lib/app-version.mjs";

const variant = process.argv[2];
const aab = process.argv.includes("--aab");
if (variant !== "lan" && variant !== "prod") {
  console.error("usage: node scripts/build-apk.mjs lan|prod [--aab]");
  process.exit(2);
}
if (aab && variant !== "prod") {
  console.error("an App Bundle is for Google Play: prod only");
  process.exit(2);
}
const MOBILE = path.join(ROOT, "apps/mobile");
const OUT_DIR = path.join(MOBILE, "build/apk");
const UPLOAD_PROPS = ["STORE_FILE", "STORE_PASSWORD", "KEY_ALIAS", "KEY_PASSWORD"].map((k) => `JUSTNOTED_UPLOAD_${k}`);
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
    // In-app purchase (milestone f): RevenueCat's public SDK keys. Without
    // them the build works, and buying Scribe says it isn't available.
    EXPO_PUBLIC_REVENUECAT_IOS_KEY: e.EXPO_PUBLIC_REVENUECAT_IOS_KEY || "",
    EXPO_PUBLIC_REVENUECAT_ANDROID_KEY: e.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY || "",
    EXPO_PUBLIC_SENTRY_DSN: e.EXPO_PUBLIC_SENTRY_DSN || "",
  };
}

// ── 2. Release signing (outside the repo) ───────────────────────────────────
// The upload key's location and passwords are Gradle properties in
// ~/.gradle/gradle.properties (JUSTNOTED_UPLOAD_*), which Gradle reads by
// itself; plugins/with-release-signing.js points the release build at them and
// refuses to build a release without them. Here we only check, to fail early.

function checkSigning() {
  const file = path.join(os.homedir(), ".gradle/gradle.properties");
  const props = fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file, "utf8")) : {};
  const missing = UPLOAD_PROPS.filter((k) => !props[k]);
  if (missing.length) fail(`release signing isn't set up: add ${missing.join(", ")} to ~/.gradle/gradle.properties (see apps/mobile/plugins/with-release-signing.js)`);
  if (!fs.existsSync(props.JUSTNOTED_UPLOAD_STORE_FILE)) fail(`JUSTNOTED_UPLOAD_STORE_FILE (${props.JUSTNOTED_UPLOAD_STORE_FILE}) doesn't exist`);
  log(`signing with ${props.JUSTNOTED_UPLOAD_STORE_FILE} (${props.JUSTNOTED_UPLOAD_KEY_ALIAS})`);
}

// ── 3. Build ────────────────────────────────────────────────────────────────

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.status !== 0) fail(`${cmd} ${args.slice(0, 3).join(" ")} … failed (exit ${r.status})`);
}

// ── Version (docs/mobile/PLAN.md "Versions") ────────────────────────────────
// Every APK takes the next build number (never reused) and gets a CHANGELOG
// line. A production APK is one per version: build the next with
// `npm run mobile:version patch` first (ALLOW_REBUILD=1 to override).

const version = readAppVersion();
const changelog = fs.readFileSync(CHANGELOG, "utf8");
const section = versionSection(changelog, version);
if (section === null) fail(`apps/mobile/CHANGELOG.md has no ${version} heading: run npm run mobile:version patch (or minor)`);
if (variant === "prod" && !aab && hasProdApk(section) && process.env.ALLOW_REBUILD !== "1") {
  fail(`${version} already has a production APK. Every APK gets a new patch version: npm run mobile:version patch -- --note "what changed"`);
}

function headCommit() {
  const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout?.trim() ?? "";
  const sha = git("rev-parse", "--short=7", "HEAD");
  // Uncommitted tracked changes (besides the build number and changelog this build writes): mark it.
  const dirty = git("status", "--porcelain", "--untracked-files=no").split("\n").filter((l) => l && !/apps\/mobile\/(build-number\.json|CHANGELOG\.md)$/.test(l));
  return sha ? `${sha}${dirty.length ? "+" : ""}` : "unknown";
}

const backend = variant === "lan" ? lanEnv() : await prodEnv();
checkSigning();
const commit = headCommit();
const build = nextBuildNumber();
log(`version ${version} (build ${build}) · commit ${commit}`);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("EXPO_PUBLIC_")));
Object.assign(env, backend, { EXPO_NO_DOTENV: "1", NODE_ENV: "production", EXPO_NO_GIT_STATUS: "1", APP_COMMIT: commit });
log(`API ${backend.EXPO_PUBLIC_API_URL} · Supabase ${backend.EXPO_PUBLIC_SUPABASE_URL}`);
if (variant === "prod") {
  log(`RevenueCat Android key: ${backend.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ? "set" : "NOT SET (in-app purchase unavailable in this build)"}`);
  log(`Sentry DSN: ${backend.EXPO_PUBLIC_SENTRY_DSN ? "set" : "NOT SET (no crash reports from this build)"}`);
}

// The editor bundle, then android/ for this variant (package name, plugins).
run("npm", ["run", "build", "-w", "@justnoted/editor-web"], { cwd: ROOT });
run("npx", ["expo", "prebuild", "-p", "android", "--clean", "--no-install"], { cwd: MOBILE, env });
try {
  // All four CPU architectures by default (~110 MB). APK_ABIS=arm64-v8a builds
  // just what current phones use: much smaller and faster to build.
  const abis = process.env.APK_ABIS ? [`-PreactNativeArchitectures=${process.env.APK_ABIS}`] : [];
  run("./gradlew", [aab ? "bundleRelease" : "assembleRelease", ...abis], { cwd: path.join(MOBILE, "android"), env });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const out = path.join(OUT_DIR, `JustNoted-${variant}-${version}-b${build}.${aab ? "aab" : "apk"}`);
  fs.copyFileSync(
    path.join(MOBILE, aab ? "android/app/build/outputs/bundle/release/app-release.aab" : "android/app/build/outputs/apk/release/app-release.apk"),
    out,
  );
  const what = aab ? `Android App Bundle build ${build} (${variant}, for Google Play)` : `Android APK build ${build} (${variant})`;
  fs.writeFileSync(CHANGELOG, addChangelogLine(fs.readFileSync(CHANGELOG, "utf8"), version, `${what} from ${commit}, ${localDate()}.`));
  log(`${aab ? "AAB" : "APK"}: ${out}`);
  log(`version ${version} (build ${build}): commit apps/mobile/build-number.json and CHANGELOG.md`);
  log(`Windows path: \\\\wsl.localhost\\${process.env.WSL_DISTRO_NAME || "Ubuntu"}${out.replace(/\//g, "\\")}`);
} finally {
  // Put android/ back to the dev build's config, so `npm run mobile:android`
  // keeps building the dev client (com.madstonedev.justnoted).
  log("restoring android/ for the dev build");
  const devEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("EXPO_PUBLIC_") && k !== "APP_VARIANT"));
  devEnv.EXPO_NO_GIT_STATUS = "1";
  spawnSync("npx", ["expo", "prebuild", "-p", "android", "--clean", "--no-install"], { cwd: MOBILE, env: devEnv, stdio: "inherit" });
}
