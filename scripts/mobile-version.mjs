#!/usr/bin/env node
// npm run mobile:version <patch|minor> [-- --note "A line." --note "Another."]
//
// Bumps the app's version (apps/mobile/package.json, its package-lock entry),
// adds the version's heading to apps/mobile/CHANGELOG.md (with any --note
// lines), commits just those files, tags the commit app-vX.Y.Z and pushes the
// tag. Minor for a milestone, patch for every fix build (docs/mobile/PLAN.md
// "Versions"). --no-push: commit and tag only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { addChangelogEntry, bumpVersion, CHANGELOG, LOCK_FILE, PACKAGE_FILE, readAppVersion, ROOT, tagFor, writeAppVersion } from "./lib/app-version.mjs";

const args = process.argv.slice(2);
const kind = args[0];
const fail = (m) => (console.error(`[mobile:version] ${m}`), process.exit(1));
if (kind !== "patch" && kind !== "minor") fail("usage: npm run mobile:version <patch|minor> [-- --note \"…\"]");
const notes = [];
for (let i = 1; i < args.length; i++) if (args[i] === "--note" && args[i + 1]) notes.push(args[++i]);
const push = !args.includes("--no-push");

const git = (...a) => {
  const r = spawnSync("git", a, { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) fail(`git ${a.join(" ")}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
};

const from = readAppVersion();
const to = bumpVersion(from, kind);
const tag = tagFor(to);
if (spawnSync("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}`], { cwd: ROOT }).status === 0) fail(`tag ${tag} already exists`);

const files = [PACKAGE_FILE, LOCK_FILE, CHANGELOG].map((f) => path.relative(ROOT, f));
const dirty = git("status", "--porcelain", "--", ...files);
if (dirty) fail(`commit or discard these first:\n${dirty}`);

const date = new Date().toISOString().slice(0, 10);
writeAppVersion(to);
fs.writeFileSync(CHANGELOG, addChangelogEntry(fs.readFileSync(CHANGELOG, "utf8"), to, date, notes));
git("commit", "-q", "-m", `App v${to}`, "--", ...files);
git("tag", "-a", tag, "-m", `JustNoted app ${to}`);
console.log(`[mobile:version] ${from} → ${to}, committed and tagged ${tag}`);
if (push) {
  git("push", "-q", "origin", tag);
  console.log(`[mobile:version] pushed ${tag}`);
}
if (!notes.length) console.log("[mobile:version] add this version's lines to apps/mobile/CHANGELOG.md");
