"use client";

import React, { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { type SubscriptionTier } from "@/types/subscription";
import { getLimits, STORE_BILLING_TEXT, type BillingState } from "@/lib/subscription";
import { PLANS, downgradeEffects, scribePriceDisplay, type BillingInterval } from "@/lib/plans";
import { openUpgradeCheckout } from "@/lib/billing-client";
import BillingIntervalToggle from "@/components/billing-interval-toggle";
import { getPortalUrl, getBillingState } from "@/app/actions/billingActions";
import { useToast } from "@/components/ui/toast";
import PlanComparison from "@/components/plan-comparison";
import { IconCheck, IconSparkles, IconInfoCircle } from "@tabler/icons-react";
import { formatDate } from "@/utils/format-date";
import { FullPageLink } from "@/components/ui/full-page-link";

const TIER_LABEL: Record<SubscriptionTier, string> = { draft: "Draft", scribe: "Scribe" };

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const unlimited = limit < 0;
  const pct = unlimited ? 0 : Math.min(100, limit === 0 ? (used > 0 ? 100 : 0) : (used / limit) * 100);
  const over = !unlimited && limit > 0 && used >= limit;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <span className="text-[13px] text-[var(--color-ink-2)]">{label}</span>
        <span className="text-meta font-[family-name:var(--font-meta)] text-[var(--color-ink-5)]">
          {used}
          {unlimited ? " · unlimited" : ` / ${limit}`}
        </span>
      </div>
      {!unlimited && (
        <div className="h-1.5 rounded-full bg-[var(--color-raised-soft)] overflow-hidden">
          <div
            className="h-full rounded-full transition-all"
            style={{ width: `${pct}%`, backgroundColor: over ? "var(--color-warn)" : "var(--color-accent-fill)" }}
          />
        </div>
      )}
    </div>
  );
}

function DowngradeSummary({ title }: { title: string }) {
  return (
    <div className="rounded-[var(--radius-9)] border border-[var(--color-hairline)] p-4">
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--color-ink-1)]">
        <IconInfoCircle size={14} className="text-[var(--color-ink-4)]" />
        {title}
      </div>
      <ul className="mt-2 space-y-1 text-[12px] text-[var(--color-ink-4)]">
        {downgradeEffects().map((e) => (
          <li key={e} className="flex items-start gap-1.5">
            <span className="mt-[6px] w-1 h-1 rounded-full bg-[var(--color-ink-6)] shrink-0" />
            {e}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function BillingSection() {
  const [supabase] = useState(createClient); // one client for this component's life
  const { showError } = useToast();
  const [loading, setLoading] = useState(true);
  const [tier, setTier] = useState<SubscriptionTier>("draft");
  const [renews, setRenews] = useState<string | null>(null);
  const [cancelAtEnd, setCancelAtEnd] = useState(false);
  // A Draft user who still has a subscription row with a period end has lapsed
  // from Scribe — used to show the "what changed" downgrade summary.
  const [lapsed, setLapsed] = useState(false);
  // How the plan is managed (resolved server-side): ok = real Stripe billing,
  // manual = comped/admin grant, billing_issue = paid-but-no-Stripe-customer,
  // app_store / play_store = bought in the app (managed on the phone).
  const [billingState, setBillingState] = useState<BillingState>("ok");
  const [compUntil, setCompUntil] = useState<string | null>(null);
  const [usage, setUsage] = useState({ notes: 0, notebooks: 0, collaborators: 0 });
  const [portalBusy, setPortalBusy] = useState(false);
  // The subscriber's actual price (may differ from today's list price).
  const [priceDisplay, setPriceDisplay] = useState<string | null>(null);
  const [interval, setBillingInterval] = useState<BillingInterval>("month");
  const [checkout, setCheckout] = useState<Record<BillingInterval, boolean>>({ month: true, year: true });
  const [checkoutBusy, setCheckoutBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !alive) { if (alive) setLoading(false); return; }

      const [state, notesCount, notebooksCount, shareRows] = await Promise.all([
        // Server-resolved plan + billing state (single source; also retires an
        // expired comp).
        getBillingState(),
        supabase.from("notes").select("id", { count: "exact", head: true }).eq("author", user.id).is("deleted_at", null),
        supabase.from("notebooks").select("id", { count: "exact", head: true }).eq("owner", user.id),
        supabase.from("shared_notes").select("id").eq("note_owner_id", user.id),
      ]);
      if (!alive) return;

      setTier(state.tier);
      setRenews(state.renews);
      setCancelAtEnd(state.cancelAtEnd);
      setLapsed(state.tier === "draft" && !!state.renews);
      setBillingState(state.billingState);
      setCompUntil(state.compUntil);
      setPriceDisplay(state.priceDisplay);
      setCheckout(state.checkout);
      if (!state.checkout.month && state.checkout.year) setBillingInterval("year");

      // Count named editors across the user's shared notes.
      let collaborators = 0;
      const shareIds = ((shareRows.data as any[]) || []).map((s) => s.id);
      if (shareIds.length > 0) {
        const { data: editorRows } = await supabase
          .from("shared_notes_readers")
          .select("id, role")
          .in("shared_note", shareIds);
        collaborators = ((editorRows as any[]) || []).filter((r) => r.role === "edit").length;
      }
      setUsage({
        notes: notesCount.count || 0,
        notebooks: notebooksCount.count || 0,
        collaborators,
      });
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [supabase]);

  const limits = getLimits(tier);
  const notebookLimit = PLANS[tier].limits.maxNotebooks;

  const upgrade = async () => {
    setCheckoutBusy(true);
    const err = await openUpgradeCheckout(interval);
    if (err) { setCheckoutBusy(false); showError(err); }
  };

  // Back-button return from Stripe restores a stale "Opening checkout…".
  useEffect(() => {
    const reset = () => setCheckoutBusy(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const manage = async () => {
    setPortalBusy(true);
    const url = await getPortalUrl();
    setPortalBusy(false);
    if (url) window.open(url, "_blank");
    else showError("Couldn’t open the billing portal.");
  };

  if (loading) {
    return <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-12 w-full rounded-[var(--radius-8)]" />)}</div>;
  }

  const isPaid = tier !== "draft";

  return (
    <div className="space-y-6">
      {/* Current plan */}
      <div className="rounded-[var(--radius-9)] border border-[var(--color-hairline)] p-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[15px] font-semibold text-[var(--color-ink-1)]">{TIER_LABEL[tier]} plan</span>
              {isPaid && (
                <span className="text-label font-[family-name:var(--font-meta)] px-1.5 py-0.5 rounded-[var(--radius-5)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)] border border-[var(--color-accent-tint-border)]">
                  active
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--color-ink-5)]">
              {!isPaid
                ? "Note-taking and sharing, free forever."
                : billingState === "manual"
                  ? compUntil
                    ? `Complimentary until ${formatDate(compUntil)}`
                    : "Complimentary. No billing to manage."
                  : billingState === "billing_issue"
                    ? "There's a problem with your billing record."
                    : billingState === "app_store" || billingState === "play_store"
                      ? [STORE_BILLING_TEXT[billingState].label, renews ? `${cancelAtEnd ? "Ends" : "Renews"} ${formatDate(renews)}` : null]
                          .filter(Boolean)
                          .join(" · ")
                    : [
                        renews
                          ? `${cancelAtEnd ? "Ends" : "Renews"} ${formatDate(renews)}`
                          : null,
                        priceDisplay,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Active"}
            </p>
          </div>
          {isPaid && (billingState === "app_store" || billingState === "play_store" ? (
            <span
              data-testid="billing-store-badge"
              className="h-8 inline-flex items-center px-2.5 rounded-[var(--radius-7)] text-label font-[family-name:var(--font-meta)] text-[var(--color-ink-3)] border border-[var(--color-hairline)]"
            >
              {billingState === "app_store" ? "App Store" : "Google Play"}
            </span>
          ) : billingState === "manual" ? (
            <span className="h-8 inline-flex items-center px-2.5 rounded-[var(--radius-7)] text-label font-[family-name:var(--font-meta)] text-[var(--color-accent-text)] border border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)]">
              Complimentary
            </span>
          ) : billingState === "billing_issue" ? (
            <FullPageLink
              href="/contact"
              className="h-8 inline-flex items-center px-2.5 rounded-[var(--radius-7)] text-label font-medium text-[var(--color-ink-2)] border border-[var(--color-border-control)] hover:bg-[var(--color-raised-soft)] transition-colors"
            >
              Contact support
            </FullPageLink>
          ) : (
            <button
              onClick={manage}
              disabled={portalBusy}
              className="h-8 px-3 rounded-[var(--radius-7)] text-[12.5px] font-medium border border-[var(--color-border-control)] text-[var(--color-ink-2)] hover:bg-[var(--color-raised-soft)] transition-colors disabled:opacity-50"
            >
              {portalBusy ? "Opening…" : "Manage"}
            </button>
          ))}
        </div>
      </div>

      {/* Downgrade summary — before cancelling (Scribe with real billing) and
          after (lapsed Draft). Manual/billing-issue accounts have no self-serve
          cancel, so it's not shown for them. */}
      {isPaid && (billingState === "app_store" || billingState === "play_store") && (
        <p data-testid="billing-store-manage" className="-mt-3 text-[12px] text-[var(--color-ink-5)]">
          {STORE_BILLING_TEXT[billingState].manage} Cancelling keeps Scribe until the end of the period you've paid for.
        </p>
      )}
      {isPaid && billingState === "ok" && <DowngradeSummary title="If you cancel, here's what changes" />}
      {lapsed && <DowngradeSummary title="You're on Draft now: what changed" />}

      {/* Usage */}
      <div>
        <div className="mb-2 text-label font-[family-name:var(--font-meta)] uppercase tracking-wider text-[var(--color-ink-5)]">Usage</div>
        <div className="space-y-3.5">
          <Meter label="Notes" used={usage.notes} limit={limits.maxNotes} />
          <Meter label="Notebooks" used={usage.notebooks} limit={notebookLimit} />
          <Meter label="Collaborators (editors)" used={usage.collaborators} limit={limits.maxCollaborators} />
        </div>
      </div>

      {/* Compare plans — the same table as /pricing, from the plan config. */}
      <div>
        <div className="mb-2 text-label font-[family-name:var(--font-meta)] uppercase tracking-wider text-[var(--color-ink-5)]">Compare plans</div>
        <PlanComparison />
      </div>

      {/* Upgrade */}
      {!isPaid && (
        <div className="rounded-[var(--radius-9)] border border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)] p-4">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--color-accent-text)]">
            <IconSparkles size={16} />
            Become a Scribe
          </div>
          <ul className="mt-2 space-y-1 text-[12.5px] text-[var(--color-ink-2)]">
            {["Share notes others can edit, with live collaboration", "Unlimited notebooks"].map((f) => (
              <li key={f} className="flex items-center gap-1.5">
                <IconCheck size={13} className="text-[var(--color-accent-text)] shrink-0" />
                {f}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <BillingIntervalToggle value={interval} onChange={setBillingInterval} />
            <span className="text-[13px] font-semibold text-[var(--color-ink-1)]">{scribePriceDisplay(interval)}</span>
          </div>
          <div className="mt-3">
            <button
              onClick={upgrade}
              disabled={checkoutBusy || ((checkout.month || checkout.year) && !checkout[interval])}
              className="h-9 px-4 rounded-[var(--radius-7)] text-[13px] font-semibold bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90 transition-opacity disabled:opacity-60"
            >
              {checkoutBusy ? "Opening checkout…" : "Upgrade to Scribe"}
            </button>
          </div>
          {(checkout.month || checkout.year) && !checkout[interval] && (
            <p className="mt-2 text-meta text-[var(--color-ink-5)]">
              {interval === "year" ? "Yearly" : "Monthly"} billing isn’t available right now. Choose{" "}
              {interval === "year" ? "Monthly" : "Yearly"} or try again later.
            </p>
          )}
          {!checkout.month && !checkout.year && (
            <p className="mt-2 text-meta text-[var(--color-ink-5)]">Checkout is being set up. The button will be live once billing is configured.</p>
          )}
        </div>
      )}
    </div>
  );
}
