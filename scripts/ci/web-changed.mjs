#!/usr/bin/env node
// Does a push change the website? Reads changed paths (one per line) on stdin;
// prints "true" if any of them is part of the web build, else "false".
// Not part of the web: the app (apps/mobile/**), docs and Markdown, the E2E
// specs, and GitHub config. Everything else (src, packages, public, package
// files, configs) is. Used by .github/workflows/deploy-guard.yml.
import { readFileSync } from "node:fs";

export const NOT_WEB = [/^apps\/mobile\//, /^docs\//, /\.md$/i, /^e2e\//, /^\.github\//, /^playwright\.config\.ts$/];

export function webChanged(paths) {
  return paths.map((p) => p.trim()).filter(Boolean).some((p) => !NOT_WEB.some((re) => re.test(p)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = readFileSync(0, "utf8");
  process.stdout.write(webChanged(input.split("\n")) ? "true" : "false");
}
