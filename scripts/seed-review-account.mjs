// Create / reset the store-review demo account (App Store and Google Play
// review). See docs/store-review-sign-in.md.
//
//   node scripts/seed-review-account.mjs <email> [--yes] [--adopt] [--env-file <path>]
//   node scripts/seed-review-account.mjs <email> --showcase --partner <email2> [--yes] ...
//   node scripts/seed-review-account.mjs --showcase --review-accounts [--yes] ...
//
// --review-accounts: take both addresses from REVIEW_LOGIN_EMAILS (the
// "+partner" one and the same address without it), so none is typed. Every
// address the script prints is masked ("re…@justnoted.app").
//
// --showcase: fuller content for store screenshots (six notes, two notebooks
// with covers, four tags, a task list) and a second demo account (<email2>,
// on Scribe) that owns a note shared with <email> (Can edit) with a short
// chat. Both accounts are reset on every run.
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
import { SAMPLE, SHOWCASE, maskEmail, pickReviewAccounts, seedReviewAccount, seedShowcase } from "./lib/review-seed.mjs";

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const envFileIdx = args.indexOf("--env-file");
const envFile = path.resolve(envFileIdx >= 0 ? args[envFileIdx + 1] : ".env.local");
const valueOf = (f) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : undefined);
let email = args.find((a, i) => !a.startsWith("--") && !["--env-file", "--partner"].includes(args[i - 1]));
const showcase = flag("--showcase");
let partner = valueOf("--partner");
const fromReviewList = flag("--review-accounts");

const fileEnv = fs.existsSync(envFile) ? dotenv.parse(fs.readFileSync(envFile)) : {};
const reviewList = process.env.REVIEW_LOGIN_EMAILS || fileEnv.REVIEW_LOGIN_EMAILS || "";
if (fromReviewList) {
  const picked = pickReviewAccounts(reviewList);
  if (!picked) {
    console.error('--review-accounts: REVIEW_LOGIN_EMAILS needs a "+partner" address and the same address without it.');
    process.exit(2);
  }
  email = picked.main;
  if (showcase) partner = picked.partner;
}
// Addresses never print in full.
const known = [email, partner, ...reviewList.split(",")].map((e) => (e || "").trim()).filter((e) => e.includes("@"));
const mask = (m) => known.reduce((t, e) => t.split(e).join(maskEmail(e)).split(e.toLowerCase()).join(maskEmail(e)), String(m));

if (!email || (showcase && !partner)) {
  console.error("Usage: node scripts/seed-review-account.mjs <email> [--showcase --partner <email2>] [--yes] [--adopt] [--env-file <path>]\n       node scripts/seed-review-account.mjs --review-accounts [--showcase] [--yes] [--env-file <path>]");
  process.exit(2);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || fileEnv.NEXT_PUBLIC_SUPABASE_URL || fileEnv.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || fileEnv.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error(`Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (env or ${envFile}).`);
  process.exit(2);
}

const reviewEmails = reviewList
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);
if (reviewEmails.length && !reviewEmails.includes(email.trim().toLowerCase())) {
  console.warn(mask(`Note: ${email} is not in REVIEW_LOGIN_EMAILS (${reviewEmails.length} listed).`));
}

console.log(`Supabase: ${new URL(url).host}`);
console.log(`Account:  ${maskEmail(email.trim().toLowerCase())}`);
if (showcase) {
  console.log(`Partner:  ${maskEmail(partner.trim().toLowerCase())} (Scribe; owns "${SHOWCASE.shared.title}", shared with the account, with chat)`);
  console.log(`Content:  ${SHOWCASE.notes.map((n) => `"${n.title}"`).join(", ")}; notebooks ${SHOWCASE.notebooks.map((n) => `"${n.name}"`).join(", ")}; tags ${SHOWCASE.tags.map((t) => t.name).join(", ")}; plan Draft`);
} else {
  console.log(`Content:  ${SAMPLE.notes.map((n) => `"${n.title}"`).join(", ")}; notebook "${SAMPLE.notebook.name}"; tag "${SAMPLE.tag.name}"; plan Draft`);
}
if (!flag("--yes")) {
  console.log("\nDry run. Re-run with --yes to create/reset the account (its existing notes, notebooks and tags are replaced).");
  process.exit(0);
}

const svc = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
try {
  const opts = { adopt: flag("--adopt"), log: (m) => console.log(mask(m)) };
  const r = showcase ? await seedShowcase(svc, email, partner, opts) : await seedReviewAccount(svc, email, opts);
  console.log(r.created ? "Done (new account)." : "Done (reset).");
} catch (e) {
  console.error(mask(`Failed: ${e instanceof Error ? e.message : e}`));
  process.exit(1);
}
