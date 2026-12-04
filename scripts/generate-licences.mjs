#!/usr/bin/env node
// Builds the app's "Open-source licences" list (Settings › About) from the
// packages the app actually ships: apps/mobile's dependencies and, for the
// workspace packages it includes (@justnoted/*, the editor bundle loaded in
// the WebView), their dependencies and peer dependencies, followed down the
// whole tree as npm installed it. Dev-only packages aren't included.
//
//   node scripts/generate-licences.mjs          writes apps/mobile/src/lib/licences.generated.json
//   node scripts/generate-licences.mjs --check  exits 1 if that file is out of date
//
// Each entry: name, version, licence (SPDX), repository URL, and the licence
// text (deduplicated: identical texts are stored once and referred to by index).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP = path.join(ROOT, "apps/mobile");
const OUT = path.join(APP, "src/lib/licences.generated.json");
const LICENCE_FILES = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown|mit|bsd|apache2?))?$/i;

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

/** Node's lookup: node_modules/<name> from `fromDir` up to the repo root. */
function resolvePkg(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const p = path.join(dir, "node_modules", name, "package.json");
    if (fs.existsSync(p)) return p;
    const up = path.dirname(dir);
    if (up === dir || !up.startsWith(ROOT)) return null;
    dir = up;
  }
}

function licenceOf(pkg) {
  const l = pkg.license ?? pkg.licenses;
  if (typeof l === "string") return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === "string" ? x : x?.type)).filter(Boolean).join(" OR ");
  if (l && typeof l === "object" && l.type) return l.type;
  return "UNKNOWN";
}

function repoOf(pkg) {
  let r = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  if (!r) return pkg.homepage ?? null;
  r = r.replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://").replace(/^ssh:\/\/git@/, "https://");
  if (/^[\w.-]+\/[\w.-]+$/.test(r)) r = `https://github.com/${r}`;
  if (r.startsWith("github:")) r = `https://github.com/${r.slice(7)}`;
  return r;
}

function licenceText(dir) {
  const f = fs.readdirSync(dir).find((n) => LICENCE_FILES.test(n));
  if (!f) return null;
  try {
    return fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").trim();
  } catch {
    return null;
  }
}

const seen = new Map(); // realpath -> entry
const isWorkspace = (name) => name.startsWith("@justnoted/");

function walk(pkgJsonPath, { workspace }) {
  const real = fs.realpathSync(pkgJsonPath);
  if (seen.has(real)) return;
  const pkg = readJson(real);
  const dir = path.dirname(real);
  if (!workspace) {
    seen.set(real, {
      name: pkg.name,
      version: pkg.version,
      licence: licenceOf(pkg),
      repository: repoOf(pkg),
      text: licenceText(dir),
    });
  } else {
    seen.set(real, null);
  }
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.optionalDependencies ?? {}), ...(workspace ? pkg.peerDependencies ?? {} : {}) };
  for (const name of Object.keys(deps)) {
    const p = resolvePkg(name, dir);
    if (!p) continue; // an optional dependency not installed on this platform
    walk(p, { workspace: isWorkspace(name) });
  }
}

walk(path.join(APP, "package.json"), { workspace: true });

const entries = [...seen.values()].filter(Boolean);
// One entry per name@version (hoisting can install the same one twice).
const byKey = new Map();
for (const e of entries) byKey.set(`${e.name}@${e.version}`, e);
const list = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

const texts = [];
const textIndex = new Map();
const packages = list.map((e) => {
  let t = null;
  if (e.text) {
    if (!textIndex.has(e.text)) {
      textIndex.set(e.text, texts.length);
      texts.push(e.text);
    }
    t = textIndex.get(e.text);
  }
  return { name: e.name, version: e.version, licence: e.licence, repository: e.repository, text: t };
});

const out = JSON.stringify({ packages, texts }, null, 0) + "\n";
if (process.argv.includes("--check")) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (cur !== out) {
    console.error("apps/mobile/src/lib/licences.generated.json is out of date: run node scripts/generate-licences.mjs");
    process.exit(1);
  }
  console.log(`licences up to date (${packages.length} packages)`);
} else {
  fs.writeFileSync(OUT, out);
  const unknown = packages.filter((p) => p.licence === "UNKNOWN").map((p) => p.name);
  console.log(`wrote ${path.relative(ROOT, OUT)}: ${packages.length} packages, ${texts.length} distinct licence texts, ${(out.length / 1024).toFixed(0)} KB`);
  if (unknown.length) console.log(`no licence field: ${unknown.join(", ")}`);
}
