// In-app account deletion (store requirement; docs/mobile/PLAN.md §5): the
// web's rules (30-day grace, typed email, Stripe cancelled first) through
// /api/v1/me/deletion. A plan bought in a store can't be cancelled by us, so
// the screen says so before the user confirms, with the way to manage it.
// Pure, so tested.
import type { BillingStatus } from "@justnoted/api-client";

export const GRACE_DAYS = 30;

/** The public page for deletion requests without the app (store listings link it). */
export const DELETE_PAGE_PATH = "/delete-account";

/** The confirmation must match the account email (case-insensitive), as on the web. */
export function confirmMatches(input: string, email: string | null | undefined): boolean {
  const a = input.trim().toLowerCase();
  const b = (email ?? "").trim().toLowerCase();
  return a.length > 0 && a === b;
}

export interface StoreWarning {
  text: string;
  /** Manage it from this phone (the plan was bought in this phone's store). */
  manageHere: boolean;
}

/** The warning for a Scribe plan billed through a store; null otherwise. */
export function storeWarning(status: Pick<BillingStatus, "tier" | "owner"> | null, platform: "ios" | "android"): StoreWarning | null {
  if (!status || status.tier !== "scribe") return null;
  if (status.owner === "app_store") {
    return {
      text: "Your Scribe plan is billed through the App Store, and deleting your account doesn't cancel it. Cancel it first on your iPhone or iPad: Settings › your name › Subscriptions.",
      manageHere: platform === "ios",
    };
  }
  if (status.owner === "play_store") {
    return {
      text: "Your Scribe plan is billed through Google Play, and deleting your account doesn't cancel it. Cancel it first in the Play Store › your profile › Payments & subscriptions › Subscriptions.",
      manageHere: platform === "android",
    };
  }
  return null;
}

/** "13 Jan 2027" for the purge date. */
export function purgeDateText(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return `${d.getDate()} ${m} ${d.getFullYear()}`;
}
