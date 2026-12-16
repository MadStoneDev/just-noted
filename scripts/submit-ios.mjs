#!/usr/bin/env node
// Upload an iOS build to TestFlight with the App Store Connect API key
// (docs/mobile/ios-build.md). No Apple ID sign-in, no app-specific password.
//
//   npm run mobile:ios:submit              the latest EAS iOS build
//   npm run mobile:ios:submit -- --id <EAS build id>
//   npm run mobile:ios:submit -- --path <file>.ipa
//
// The key itself stays outside the repo: ~/.justnoted/apple/AuthKey_EAS.p8
// (EXPO_ASC_API_KEY_PATH to put it elsewhere). Its key ID and issuer ID are
// read from apps/mobile/.env.asc.local (git-ignored: .env*.local):
//
//   EXPO_ASC_KEY_ID=ABC123DEFG
//   EXPO_ASC_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
//
// They're passed to eas-cli in its own variable names, which eas.json's
// submit profile reads ("$EXPO_ASC_KEY_ID" …). This script never opens the
// .p8: eas-cli reads it and sends it to EAS for the upload.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import dotenv from "dotenv";
import { addChangelogLine, CHANGELOG, localDate, MOBILE, readAppVersion, ROOT, versionSection } from "./lib/app-version.mjs";

const ENV_FILE = path.join(MOBILE, ".env.asc.local");
const DEFAULT_KEY = path.join(os.homedir(), ".justnoted/apple/AuthKey_EAS.p8");
const log = (m) => console.log(`[ios:submit] ${m}`);
const fail = (m) => {
  console.error(`[ios:submit] ${m}`);
  process.exit(1);
};
const how = "see docs/mobile/ios-build.md, \"Submitting to TestFlight\"";

if (!fs.existsSync(ENV_FILE)) fail(`apps/mobile/.env.asc.local doesn't exist. Create it with EXPO_ASC_KEY_ID=… and EXPO_ASC_ISSUER_ID=… (${how})`);
const file = dotenv.parse(fs.readFileSync(ENV_FILE, "utf8"));
const keyId = (process.env.EXPO_ASC_KEY_ID || file.EXPO_ASC_KEY_ID || "").trim();
const issuerId = (process.env.EXPO_ASC_ISSUER_ID || file.EXPO_ASC_ISSUER_ID || "").trim();
const keyPath = path.resolve((process.env.EXPO_ASC_API_KEY_PATH || file.EXPO_ASC_API_KEY_PATH || DEFAULT_KEY).replace(/^~(?=\/)/, os.homedir()));

if (!/^[A-Z0-9]{10}$/.test(keyId)) fail(`EXPO_ASC_KEY_ID in apps/mobile/.env.asc.local should be the key's 10-character ID (App Store Connect › Users and Access › Integrations) (${how})`);
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuerId)) fail(`EXPO_ASC_ISSUER_ID in apps/mobile/.env.asc.local should be the issuer ID shown above the keys list (a UUID) (${how})`);
if (!fs.existsSync(keyPath)) fail(`the API key isn't at ${keyPath} (${how})`);
if (keyPath.startsWith(ROOT + path.sep)) fail(`the API key must live outside the repo, not at ${keyPath}`);
const st = fs.statSync(keyPath);
if (!st.isFile() || st.size === 0) fail(`${keyPath} isn't a key file`);
if ((st.mode & 0o077) !== 0) log(`NOTE: ${keyPath} is readable by other users on this machine: chmod 600 it`);

const passthrough = process.argv.slice(2);
const which = passthrough.some((a) => a === "--id" || a === "--path" || a.startsWith("--id=") || a.startsWith("--path=")) ? [] : ["--latest"];
const version = readAppVersion();
// --latest uploads the newest EAS iOS build: the newest "iOS build N" line in
// the CHANGELOG (newest first). Not build-number.json: an Android build made
// after it has a higher number.
const latestIos = fs.readFileSync(CHANGELOG, "utf8").match(/^- iOS build (\d+)/m)?.[1] ?? null;
log(`key ${keyId} (${path.basename(keyPath)}) · version ${version} · ${which.length ? `latest EAS iOS build (${latestIos ? `build ${latestIos}` : "build number unknown"})` : passthrough.join(" ")}`);

const env = { ...process.env, EXPO_ASC_KEY_ID: keyId, EXPO_ASC_ISSUER_ID: issuerId, EXPO_ASC_API_KEY_PATH: keyPath };
const r = spawnSync("npx", ["eas-cli@latest", "submit", "-p", "ios", "--profile", "production", ...which, ...passthrough], { cwd: MOBILE, env, stdio: "inherit" });
if (r.status !== 0) fail("eas submit failed");

if (which.length && versionSection(fs.readFileSync(CHANGELOG, "utf8"), version) !== null) {
  fs.writeFileSync(CHANGELOG, addChangelogLine(fs.readFileSync(CHANGELOG, "utf8"), version, `Uploaded iOS build ${latestIos ?? "(latest EAS build)"} to TestFlight, ${localDate()}.`));
  log("commit apps/mobile/CHANGELOG.md");
}
log("Apple processes the build for 5–30 minutes; then add it to an internal testing group in TestFlight.");
