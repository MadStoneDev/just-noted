// The app's version and build number (docs/mobile/PLAN.md "Versions"). Pure
// parts are exported for tests; the file helpers read and write the two
// sources of truth:
//   apps/mobile/package.json "version"   X.Y.Z (minor per milestone, patch per fix build)
//   apps/mobile/build-number.json        the last build number used; every
//                                         build takes the next one (Android
//                                         versionCode, iOS buildNumber), never reused
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const MOBILE = path.join(ROOT, "apps/mobile");
const PKG = path.join(MOBILE, "package.json");
const BUILD = path.join(MOBILE, "build-number.json");
const LOCK = path.join(ROOT, "package-lock.json");
export const CHANGELOG = path.join(MOBILE, "CHANGELOG.md");

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** 0.4.0 + patch → 0.4.1; 0.4.3 + minor → 0.5.0. */
export function bumpVersion(version, kind) {
  const m = SEMVER.exec(version);
  if (!m) throw new Error(`not a version: ${version}`);
  const [maj, min, pat] = m.slice(1).map(Number);
  if (kind === "patch") return `${maj}.${min}.${pat + 1}`;
  if (kind === "minor") return `${maj}.${min + 1}.0`;
  throw new Error(`bump kind must be patch or minor, not ${kind}`);
}

/** Today as YYYY-MM-DD in this machine's time zone (not UTC: Australia is a day ahead most mornings). */
export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The tag for a version. */
export const tagFor = (version) => `app-v${version}`;

/**
 * The CHANGELOG with a new version's heading (newest first, below the
 * title and intro), and any lines under it. Refuses a heading that's there.
 */
export function addChangelogEntry(text, version, date, lines = []) {
  if (new RegExp(`^## ${version.replace(/\./g, "\\.")}\\b`, "m").test(text)) throw new Error(`CHANGELOG already has ${version}`);
  const entry = [`## ${version} (${date})`, "", ...(lines.length ? lines.map((l) => `- ${l}`) : ["- "]), ""].join("\n");
  const first = text.search(/^## /m);
  if (first === -1) return `${text.replace(/\s*$/, "")}\n\n${entry}`;
  return `${text.slice(0, first)}${entry}\n${text.slice(first)}`;
}

/** Add a line under an existing version's heading (the build script's "built" line, a fix). */
export function addChangelogLine(text, version, line) {
  const re = new RegExp(`^## ${version.replace(/\./g, "\\.")}\\b.*$`, "m");
  const m = re.exec(text);
  if (!m) throw new Error(`CHANGELOG has no ${version} heading`);
  const start = m.index + m[0].length;
  const next = text.slice(start).search(/^## /m);
  const end = next === -1 ? text.length : start + next;
  const lines = text
    .slice(start, end)
    .split("\n")
    .filter((l) => l.trim() && l.trim() !== "-");
  lines.push(`- ${line}`);
  const rest = text.slice(end);
  return `${text.slice(0, start)}\n\n${lines.join("\n")}\n${rest ? `\n${rest}` : ""}`;
}

/** A version's CHANGELOG lines (null: no heading for it). */
export function versionSection(text, version) {
  const m = new RegExp(`^## ${version.replace(/\./g, "\\.")}\\b.*$`, "m").exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

/** Was a production APK already built for this version? (One per version: the next gets a new patch.) */
export function hasProdApk(section) {
  // "Android APK build N (prod)" (to 0.5.3), "Android build N (prod): APK and App Bundle" since.
  return /^- Android (APK )?build \d+ \(prod\)/m.test(section ?? "");
}

/** A build or upload record line, not a change people would read about. */
const RECORD_LINE = /^(Android|iOS)\b.*\bbuild \d+|^Uploaded to Google Play/;

/** Google Play's limit for a release's notes, per language. */
export const PLAY_NOTES_MAX = 500;

/**
 * The version's CHANGELOG lines as Google Play release notes: its change
 * bullets (not the build and upload records), whole lines only, within
 * Play's 500 characters (an ellipsis line when some had to go).
 */
export function playReleaseNotes(section, max = PLAY_NOTES_MAX) {
  const lines = (section ?? "")
    .split("\n")
    .map((l) => /^- (.*)$/.exec(l.trim())?.[1]?.trim())
    .filter((l) => l && !RECORD_LINE.test(l))
    .map((l) => `• ${l}`);
  const more = "• …and smaller fixes.";
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const next = [...out, lines[i]].join("\n");
    const room = i < lines.length - 1 ? max - more.length - 1 : max;
    if (next.length > room) {
      if (!out.length) return lines[i].slice(0, max - 1) + "…";
      return [...out, more].join("\n");
    }
    out.push(lines[i]);
  }
  return out.join("\n");
}

export function readAppVersion() {
  return JSON.parse(fs.readFileSync(PKG, "utf8")).version;
}

/** Set the version in apps/mobile/package.json and its entry in package-lock.json. */
export function writeAppVersion(version) {
  const pkg = JSON.parse(fs.readFileSync(PKG, "utf8"));
  pkg.version = version;
  fs.writeFileSync(PKG, JSON.stringify(pkg, null, 2) + "\n");
  if (fs.existsSync(LOCK)) {
    const lock = JSON.parse(fs.readFileSync(LOCK, "utf8"));
    if (lock.packages?.["apps/mobile"]) {
      lock.packages["apps/mobile"].version = version;
      fs.writeFileSync(LOCK, JSON.stringify(lock, null, 2) + "\n");
    }
  }
}

export function readBuildNumber() {
  return JSON.parse(fs.readFileSync(BUILD, "utf8")).build;
}

/** Take the next build number (written back: never reused). */
export function nextBuildNumber() {
  const build = readBuildNumber() + 1;
  fs.writeFileSync(BUILD, JSON.stringify({ build }, null, 2) + "\n");
  return build;
}

export const BUILD_NUMBER_FILE = BUILD;
export const PACKAGE_FILE = PKG;
export const LOCK_FILE = LOCK;
