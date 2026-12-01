// The caller's plan and Trash retention, shared by the server actions
// (getTrashState in src/app/actions/supabaseActions.ts) and the mobile API
// (/api/v1/notes/trash, /api/v1/me/plan), so the app shows the same limits
// and hides the same trashed notes as the web.
//
// Not a "use server" file: takes a resolved {supabase, userId}.

import type { NoteDb } from "@/lib/notes-service";
import type { SubscriptionTier } from "@/types/subscription";
import { resolvePlanTier } from "@/lib/subscription";
import { PLANS, type Plan } from "@/lib/plans";
import { countNotebooks } from "@/lib/notebooks-service";
import { DEFAULT_SCRIBE_RETENTION_DAYS, isScribeRetentionDays, resolveRetentionDays } from "@/lib/retention";

export interface TrashRetention {
  tier: SubscriptionTier;
  /** The window the Trash honours now (Draft 30; Scribe 60 or 90). */
  retentionDays: number;
  /** The Scribe preference (60/90), kept across a downgrade. */
  scribeRetentionPref: number;
  /** Downgrade grace anchor (ISO): when paid access ended; null otherwise. */
  graceAnchor: string | null;
}

/** The caller's tier and Trash window, from their subscription row. */
export async function getTrashRetention({ supabase, userId }: NoteDb): Promise<TrashRetention> {
  const { data } = await supabase
    .from("subscriptions")
    .select("tier, status, plan_source, comp_until, trash_retention_days, current_period_end")
    .eq("user_id", userId)
    .maybeSingle();

  const sub = data as
    | {
        tier?: string;
        status?: string;
        plan_source?: string | null;
        comp_until?: string | null;
        trash_retention_days?: number;
        current_period_end?: string | null;
      }
    | null;
  const tier: SubscriptionTier = resolvePlanTier(sub);
  const isScribe = tier === "scribe";
  const scribePref = isScribeRetentionDays(sub?.trash_retention_days)
    ? sub!.trash_retention_days!
    : DEFAULT_SCRIBE_RETENTION_DAYS;

  // Downgrade grace: a lapsed Scribe keeps the (now 30-day) Draft window
  // measured from when paid access ended (current_period_end), not from each
  // note's deletion. So notes trashed under a longer Scribe window get at least
  // 30 more days from the downgrade date instead of being purged early. Null for
  // active Scribe and for anyone who never subscribed.
  const graceAnchor = !isScribe && sub?.current_period_end ? sub.current_period_end : null;

  return {
    tier,
    retentionDays: resolveRetentionDays(tier, scribePref),
    scribeRetentionPref: scribePref,
    graceAnchor,
  };
}

export interface PlanInfo {
  tier: SubscriptionTier;
  limits: Plan["limits"];
  retention: Plan["retention"] & {
    retentionDays: number;
    scribeRetentionPref: number;
    graceAnchor: string | null;
  };
  features: Plan["features"];
  notebookCount: number;
}

/** What the app needs to show the web's limit messages up front. */
export async function getPlanInfo(db: NoteDb): Promise<PlanInfo> {
  const r = await getTrashRetention(db);
  const plan: Plan = PLANS[r.tier];
  const notebookCount = await countNotebooks(async () => db);
  if (notebookCount === null) throw new Error("Failed to count notebooks");
  return {
    tier: r.tier,
    limits: plan.limits,
    retention: {
      ...plan.retention,
      retentionDays: r.retentionDays,
      scribeRetentionPref: r.scribeRetentionPref,
      graceAnchor: r.graceAnchor,
    },
    features: plan.features,
    notebookCount,
  };
}
