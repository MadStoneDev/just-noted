// `npm run dev:local-stack`: the web app on :3050 against the LOCAL stack
// (local Supabase + Valkey from .env.e2e), reachable from a phone through
// `adb reverse` or the LAN. For testing the mobile app's /api/v1 without
// touching production. Start the stack first: `npx supabase start` and
// `docker compose -f e2e/docker-compose.yml up -d`.
import { spawn } from "node:child_process";
import { localStackEnv, ROOT } from "./local-stack-env.mjs";

const env = { ...process.env, ...localStackEnv() };
console.log(`[local-stack] web on http://localhost:3050 → Supabase ${env.NEXT_PUBLIC_SUPABASE_URL}`);
const child = spawn("npx", ["next", "dev", "--turbopack", "--port", "3050", "--hostname", "0.0.0.0"], {
  cwd: ROOT,
  env,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
