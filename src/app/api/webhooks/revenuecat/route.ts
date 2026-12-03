// POST /api/webhooks/revenuecat  RevenueCat's webhook (docs/mobile/PLAN.md §5).
// Authorization must equal REVENUECAT_WEBHOOK_SECRET (set the same value as
// the webhook's Authorization header in RevenueCat). The event body is only a
// nudge: each account it names is re-read from RevenueCat's REST API
// (REVENUECAT_SECRET_API_KEY) and its store rows rewritten (lib/revenuecat.ts).
// It keeps working when in-app purchase is switched off (IAP_IOS/IAP_ANDROID),
// so existing store subscribers keep syncing.
import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/utils/supabase/server";
import { handleRevenueCatWebhook, revenueCatFetcher } from "@/lib/revenuecat";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const secretSet = !!process.env.REVENUECAT_WEBHOOK_SECRET;
  const r = await handleRevenueCatWebhook(request.headers.get("authorization"), body, {
    svc: secretSet ? createServiceRoleClient() : { from: () => { throw new Error("not configured"); } },
    fetchSubscriber: revenueCatFetcher(),
  });
  if (r.outcome === "not_configured") console.error("[revenuecat] webhook isn't configured: set REVENUECAT_WEBHOOK_SECRET and REVENUECAT_SECRET_API_KEY");
  if (r.outcome === "unauthorized") console.error("[revenuecat] webhook with a wrong Authorization header");
  return NextResponse.json({ ok: r.status === 200, outcome: r.outcome }, { status: r.status });
}
