import type { Instrumentation } from "next";
import { serverDsn, sentryOptions } from "@/lib/sentry-config";

// Runs once when the Next server starts (web pages and /api/v1 alike): say
// loudly in the logs if the Supabase settings look wrong (lib/supabase-config-check.ts),
// and start Sentry when a DSN is set (lib/sentry-config.ts).
export async function register() {
  const dsn = serverDsn();
  if (dsn) {
    const Sentry = await import("@sentry/nextjs");
    Sentry.init(sentryOptions(dsn));
  }
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportSupabaseConfig } = await import("@/lib/supabase-config-check");
  if (!reportSupabaseConfig("server start")) console.log("[config] Supabase settings look right.");
}

// Errors in server components, route handlers and server actions.
export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!serverDsn()) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.captureRequestError(...args);
};
