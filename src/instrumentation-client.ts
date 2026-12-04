// Runs in the browser before the app starts (Next 15). Sentry only when a DSN
// is set (lib/sentry-config.ts), loaded on demand.
import { clientDsn, sentryOptions } from "@/lib/sentry-config";

const dsn = clientDsn();
if (dsn) {
  void import("@sentry/nextjs").then((Sentry) => Sentry.init(sentryOptions(dsn)));
}
