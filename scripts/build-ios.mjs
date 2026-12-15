#!/usr/bin/env node
// The iOS production build (docs/mobile/ios-build.md). Same versioning as the
// Android builds: takes the next build number (never reused), records a
// CHANGELOG line, and asks you to commit both afterwards.
//
//   node scripts/build-ios.mjs            EAS cloud build (uses EAS build credits)
//   node scripts/build-ios.mjs --local    on a Mac with Xcode: same recipe, on the Mac
//   node scripts/build-ios.mjs --dry-run  checks and prints what it would run
//
// The JavaScript's EXPO_PUBLIC_* values come from the EAS "production"
// environment (eas.json), not .env.local: the build servers never see it
// (EAS uploads the working tree minus .gitignore'd files, so also not the
// generated editor bundle: package.json's eas-build-post-install builds it there).
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { addChangelogLine, CHANGELOG, localDate, MOBILE, nextBuildNumber, readAppVersion, readBuildNumber, ROOT, versionSection } from "./lib/app-version.mjs";

const local = process.argv.includes("--local");
const dry = process.argv.includes("--dry-run");
const log = (m) => console.log(`[ios] ${m}`);
const fail = (m) => {
  console.error(`[ios] ${m}`);
  process.exit(1);
};

if (local && process.platform !== "darwin") fail("--local needs a Mac with Xcode. Without one, run the EAS cloud build (no --local).");
const version = readAppVersion();
const section = versionSection(fs.readFileSync(CHANGELOG, "utf8"), version);
if (section === null) fail(`CHANGELOG.md has no ${version} heading: npm run mobile:version patch (or minor)`);
// One iOS build per version, as for Android: the next one gets a new patch version.
if (/^- iOS build \d+/m.test(section) && process.env.ALLOW_REBUILD !== "1" && !dry) {
  fail(`${version} already has an iOS build. Every build gets a new patch version: npm run mobile:version patch -- --note "what changed"`);
}

const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout?.trim() ?? "";
const dirty = git("status", "--porcelain", "--untracked-files=no").split("\n").filter((l) => l && !/apps\/mobile\/(build-number\.json|CHANGELOG\.md)$/.test(l));
if (dirty.length && !dry) fail("Commit your changes first: the cloud build uploads the committed project.");
const commit = git("rev-parse", "--short=7", "HEAD") || "unknown";

const args = ["eas-cli@latest", "build", "-p", "ios", "--profile", "production", ...(local ? ["--local"] : [])];
if (dry) {
  log(`version ${version}, next build ${readBuildNumber() + 1}, commit ${commit}`);
  log(`would run: npm run build -w @justnoted/editor-web && (cd apps/mobile && npx ${args.join(" ")})`);
  process.exit(0);
}

const build = nextBuildNumber();
log(`version ${version} (build ${build}) · commit ${commit} · ${local ? "local (Mac)" : "EAS cloud"}`);
const run = (cmd, a, opts) => {
  const r = spawnSync(cmd, a, { stdio: "inherit", ...opts });
  if (r.status !== 0) fail(`${cmd} ${a.join(" ")} failed`);
};
run("npm", ["run", "build", "-w", "@justnoted/editor-web"], { cwd: ROOT });
run("npx", args, { cwd: MOBILE, env: { ...process.env, APP_COMMIT: commit } });
fs.writeFileSync(CHANGELOG, addChangelogLine(fs.readFileSync(CHANGELOG, "utf8"), version, `iOS build ${build} (production, ${local ? "built on a Mac" : "EAS"}) from ${commit}, ${localDate()}.`));
log(`done. Commit apps/mobile/build-number.json and CHANGELOG.md. Upload to TestFlight: npm run mobile:ios:submit`);
