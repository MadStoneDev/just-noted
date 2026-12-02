// Runs once when the Next server starts (web pages and /api/v1 alike): say
// loudly in the logs if the Supabase settings look wrong (lib/supabase-config-check.ts).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportSupabaseConfig } = await import("@/lib/supabase-config-check");
  if (!reportSupabaseConfig("server start")) console.log("[config] Supabase settings look right.");
}
