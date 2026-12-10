// Create / reset the store-review demo account (App Store and Google Play
// review). See docs/store-review-sign-in.md.
//
//   node scripts/seed-review-account.mjs <email> [--yes] [--adopt] [--env-file <path>]
//
// Talks to Supabase over HTTPS only (Admin API + REST, service-role key): no
// database connection string. Reads NEXT_PUBLIC_SUPABASE_URL (or
// SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY from the environment, else from
// --env-file (default .env.local, the production env).
//
// Without --yes it only prints what it would do. Re-running resets the
// account's content to the sample notes and its plan to Draft. It refuses an
// existing account it didn't create (it would delete that person's notes)
// unless --adopt.

import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { SAMPLE, seedReviewAccount } from "./lib/review-seed.mjs";

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const envFileIdx = args.indexOf("--env-file");
const envFile = path.resolve(envFileIdx >= 0 ? args[envFileIdx + 1] : ".env.local");
const email = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--env-file");

if (!email) {
  console.error("Usage: node scripts/seed-review-account.mjs <email> [--yes] [--adopt] [--env-file <path>]");
  process.exit(2);
}

const fileEnv = fs.existsSync(envFile) ? dotenv.parse(fs.readFileSync(envFile)) : {};
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || fileEnv.NEXT_PUBLIC_SUPABASE_URL || fileEnv.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || fileEnv.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error(`Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (env or ${envFile}).`);
  process.exit(2);
}

const reviewEmails = (process.env.REVIEW_LOGIN_EMAILS || fileEnv.REVIEW_LOGIN_EMAILS || "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);
if (reviewEmails.length && !reviewEmails.includes(email.trim().toLowerCase())) {
  console.warn(`Note: ${email} is not in REVIEW_LOGIN_EMAILS (${reviewEmails.join(", ")}).`);
}

console.log(`Supabase: ${new URL(url).host}`);
console.log(`Account:  ${email.trim().toLowerCase()}`);
console.log(`Content:  ${SAMPLE.notes.map((n) => `"${n.title}"`).join(", ")}; notebook "${SAMPLE.notebook.name}"; tag "${SAMPLE.tag.name}"; plan Draft`);
if (!flag("--yes")) {
  console.log("\nDry run. Re-run with --yes to create/reset the account (its existing notes, notebooks and tags are replaced).");
  process.exit(0);
}

const svc = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
try {
  const r = await seedReviewAccount(svc, email, { adopt: flag("--adopt"), log: (m) => console.log(m) });
  console.log(r.created ? "Done (new account)." : "Done (reset).");
} catch (e) {
  console.error(`Failed: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
