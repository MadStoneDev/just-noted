// Shared by dev-local-stack.mjs and mobile-local-stack.mjs: the ISOLATED local
// stack's env (local Supabase + local Valkey from .env.e2e), never production.
// Same deny-by-default rule as the E2E server (e2e/fixtures/env.ts): every
// .env.local key is blanked, then .env.e2e applied; mail and billing keys stay
// blank.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MUST_BE_BLANK = ["RESEND_API_KEY", "RESEND", "MAILERSEND_API", "STRIPE_SECRET_KEY"];

function parse(file) {
  try {
    return dotenv.parse(fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r/g, ""));
  } catch {
    return {};
  }
}

export function localStackEnv() {
  const e2e = parse(".env.e2e");
  if (!e2e.NEXT_PUBLIC_SUPABASE_URL) {
    throw new Error(".env.e2e is missing or has no NEXT_PUBLIC_SUPABASE_URL (see e2e/README.md)");
  }
  const prodHost = (() => {
    try {
      return new URL(parse(".env.local").NEXT_PUBLIC_SUPABASE_URL).host;
    } catch {
      return null;
    }
  })();
  const host = new URL(e2e.NEXT_PUBLIC_SUPABASE_URL).host;
  if (host === "supabase.justnoted.app" || (prodHost && host === prodHost)) {
    throw new Error(`refusing: .env.e2e points at the production Supabase (${host})`);
  }
  const env = {};
  for (const k of Object.keys(parse(".env.local"))) env[k] = "";
  Object.assign(env, e2e);
  for (const k of MUST_BE_BLANK) env[k] = "";
  return env;
}
