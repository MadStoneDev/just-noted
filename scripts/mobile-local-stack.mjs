// `npm run mobile:local-stack`: Metro for the dev build, with the app pointed
// at the LOCAL stack instead of production:
//   Supabase  http://localhost:54321  (local Supabase; sign-in codes land in Mailpit,
//                                      http://127.0.0.1:54324)
//   API       http://localhost:3050   (`npm run dev:local-stack` in another terminal)
// and `adb reverse` for those ports plus Metro's 8081, so a phone on USB
// reaches them as localhost. Captcha is off locally, so no Turnstile key.
// Process env wins over apps/mobile/.env.local (Expo doesn't override it).
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { localStackEnv, ROOT } from "./local-stack-env.mjs";

const stack = localStackEnv();
const supabaseUrl = new URL(stack.NEXT_PUBLIC_SUPABASE_URL);
const supabasePort = supabaseUrl.port || "54321";

for (const port of ["8081", "3050", supabasePort]) {
  try {
    execFileSync("adb", ["reverse", `tcp:${port}`, `tcp:${port}`], { stdio: "pipe" });
    console.log(`[local-stack] adb reverse tcp:${port}`);
  } catch (e) {
    console.warn(`[local-stack] adb reverse tcp:${port} failed (is the phone connected? \`adb devices\`): ${String(e.stderr || e.message).trim()}`);
  }
}

const env = {
  ...process.env,
  EXPO_PUBLIC_SUPABASE_URL: `http://localhost:${supabasePort}`,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: stack.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  EXPO_PUBLIC_API_URL: "http://localhost:3050",
  EXPO_PUBLIC_TURNSTILE_SITE_KEY: "",
};
console.log("[local-stack] app → Supabase http://localhost:" + supabasePort + ", API http://localhost:3050");
const child = spawn("npm", ["start", "--", ...process.argv.slice(2)], {
  cwd: path.join(ROOT, "apps/mobile"),
  env,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
