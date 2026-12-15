#!/usr/bin/env node
// The release check: `npm run release:check`. Run it before every release
// build (web deploy, APK/AAB, iOS) and before pushing release work. It runs:
//   1. ESLint over the whole repo (web, mobile, packages, e2e), no warnings
//   2. TypeScript: the web app, the E2E specs, and every workspace's typecheck
//      (core, api-client, editor-web, mobile)
//   3. Every Vitest suite: the root (web + scripts) and every workspace
//      (core, api-client, editor-web, mobile)
// Every step runs even if an earlier one fails; the summary lists each, and
// the exit code is non-zero if any failed. The seeded Playwright E2E run is
// separate (`npm run test:e2e`, see e2e/README.md): it needs the local stack.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const steps = [
  ["Lint (eslint, whole repo)", "npm", ["run", "lint"]],
  ["Types: web app", "npx", ["tsc", "--noEmit", "-p", "tsconfig.json"]],
  ["Types: E2E specs", "npx", ["tsc", "--noEmit", "-p", "e2e/tsconfig.json"]],
  ["Types: workspaces (core, api-client, editor-web, mobile)", "npm", ["run", "typecheck", "--workspaces", "--if-present"]],
  ["Tests: root + every workspace", "npm", ["test", "--workspaces", "--include-workspace-root"]],
];

const results = [];
for (const [name, cmd, args] of steps) {
  console.log(`\n━━ ${name}\n$ ${cmd} ${args.join(" ")}`);
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit" });
  results.push({ name, ok: r.status === 0, secs: ((Date.now() - t0) / 1000).toFixed(0) });
}

console.log("\n━━ Release check");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name} (${r.secs}s)`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} step(s) failed: not releasable.` : "\nAll steps passed.");
process.exit(failed ? 1 : 0);
