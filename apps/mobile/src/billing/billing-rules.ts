// In-app purchase of Scribe (milestone f, docs/mobile/PLAN.md §5): what the
// Plan and Scribe screens show. Pure, so tested.
//
// Store rules (PLAN.md §5 "Store rules on mentioning the website price"):
// the app never shows the website's price, never says it's cheaper on the
// web and never links to the web to buy. A web (Stripe) subscriber sees
// "Billed through the JustNoted website" and nothing to tap.

export type Platform = "ios" | "android";
export type Owner = "stripe" | "manual" | "app_store" | "play_store";

/** The server's answer (GET /api/v1/billing/status), as the app reads it. */
export interface BillingStatusLike {
  tier: "draft" | "scribe";
  owner: Owner;
  canPurchase: boolean;
  block: "already_scribe" | "billing_issue" | "iap_off" | "unknown_platform" | null;
  iap: boolean;
  plan: {
    interval: "month" | "year" | null;
    productId: string | null;
    periodEnd: string | null;
    willRenew: boolean | null;
    compUntil: string | null;
    billingIssue: boolean;
  };
}

/** The RevenueCat entitlement and the store product ids (set up the same in both stores). */
export const ENTITLEMENT = "scribe";
export const PRODUCTS = {
  ios: { month: "justnoted_scribe_monthly", year: "justnoted_scribe_yearly" },
  // Play: one subscription "justnoted_scribe" with base plans "monthly" and "yearly".
  android: { month: "justnoted_scribe:monthly", year: "justnoted_scribe:yearly" },
} as const;
export const PLAY_SUBSCRIPTION_ID = "justnoted_scribe";

/** "4 Jan 2027". */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return `${d.getDate()} ${m} ${d.getFullYear()}`;
}

export type ManageTarget =
  | { kind: "app_store"; url: string } // Purchases.showManageSubscriptions(), else this URL
  | { kind: "play_store"; url: string }
  | { kind: "none" };

export function playManageUrl(productId: string | null, packageName: string): string {
  const sku = (productId ?? PLAY_SUBSCRIPTION_ID).split(":")[0] || PLAY_SUBSCRIPTION_ID;
  return `https://play.google.com/store/account/subscriptions?sku=${encodeURIComponent(sku)}&package=${encodeURIComponent(packageName)}`;
}
export const IOS_MANAGE_URL = "https://apps.apple.com/account/subscriptions";

export interface PlanModel {
  /** "Scribe" / "Draft (free)". */
  title: string;
  /** The lines under it. */
  lines: string[];
  /** Where "Manage subscription" goes (only for a plan bought in a store). */
  manage: ManageTarget;
  /** The manage button's label, e.g. "Manage in Google Play". */
  manageLabel: string | null;
  /** A store plan bought on the other platform: manage it there. */
  otherPlatformNote: string | null;
  /** Show "Get Scribe" (opens the purchase screen). */
  showUpgrade: boolean;
  /** A warning line (billing problem). */
  warning: string | null;
}

const STORE_NAME: Record<"app_store" | "play_store", string> = { app_store: "the App Store", play_store: "Google Play" };

/** The Plan screen (PLAN.md §5 "What each kind of subscriber sees in the app"). */
export function planModel(status: BillingStatusLike, platform: Platform, packageName: string): PlanModel {
  const p = status.plan;
  const scribe = status.tier === "scribe";
  const model: PlanModel = {
    title: scribe ? "Scribe" : "Draft (free)",
    lines: [],
    manage: { kind: "none" },
    manageLabel: null,
    otherPlatformNote: null,
    showUpgrade: !scribe && status.canPurchase,
    warning: null,
  };
  if (!scribe) {
    model.lines.push("Note-taking and sharing, free forever.");
    if (status.block === "billing_issue") model.warning = "Your subscription has a payment problem. Sign in to your account where you subscribed to fix it.";
    return model;
  }

  if (status.owner === "manual") {
    model.lines.push(p.compUntil ? `Complimentary until ${fmtDate(p.compUntil)}.` : "Complimentary. Nothing to pay or manage.");
    return model;
  }

  const ends = p.periodEnd ? fmtDate(p.periodEnd) : "";
  const renewLine = ends ? (p.willRenew === false ? `Cancelled. Scribe until ${ends}, then Draft.` : `Renews ${ends}.`) : null;

  if (status.owner === "stripe") {
    // No price, no link, no button (store rules).
    model.lines.push("Billed through the JustNoted website.");
    if (renewLine) model.lines.push(renewLine);
    return model;
  }

  const store = status.owner;
  const interval = p.interval === "year" ? "Yearly" : p.interval === "month" ? "Monthly" : null;
  model.lines.push(`${interval ? `${interval}, billed` : "Billed"} through ${STORE_NAME[store]}.`);
  if (renewLine) model.lines.push(renewLine);
  if (p.billingIssue) model.warning = `${store === "app_store" ? "Apple" : "Google"} couldn't take the last payment. Update your payment method to keep Scribe.`;

  const here = (store === "app_store" && platform === "ios") || (store === "play_store" && platform === "android");
  if (here) {
    model.manage = store === "app_store" ? { kind: "app_store", url: IOS_MANAGE_URL } : { kind: "play_store", url: playManageUrl(p.productId, packageName) };
    model.manageLabel = store === "app_store" ? "Manage in the App Store" : "Manage in Google Play";
  } else {
    model.otherPlatformNote =
      store === "app_store"
        ? "Bought on an iPhone or iPad: manage or cancel it there, in Settings › your name › Subscriptions."
        : "Bought on Android: manage or cancel it there, in the Play Store › your profile › Payments & subscriptions.";
  }
  return model;
}

export type PaywallMode =
  | "sign_in" // guests can't buy (an anonymous purchase could never reach an account)
  | "offline"
  | "loading"
  | "unavailable" // IAP off, or the store isn't available on this build
  | "owned" // Scribe already, from any source
  | "billing_issue"
  | "buy";

export function paywallMode(input: {
  signedIn: boolean;
  online: boolean;
  status: BillingStatusLike | null;
  storeReady: boolean;
}): PaywallMode {
  if (!input.signedIn) return "sign_in";
  if (!input.status) return input.online ? "loading" : "offline";
  if (input.status.tier === "scribe" || input.status.block === "already_scribe") return "owned";
  if (input.status.block === "billing_issue") return "billing_issue";
  if (!input.status.canPurchase || !input.storeReady) return "unavailable";
  return "buy";
}

/** What a failed purchase or restore says. null: say nothing (the person cancelled). */
export function purchaseErrorMessage(code: string | null | undefined, userCancelled?: boolean | null): string | null {
  if (userCancelled || code === "1") return null;
  switch (code) {
    case "20":
      return "Your payment is pending. Scribe switches on as soon as the store confirms it.";
    case "6":
      return "You already have this subscription. Tap Restore purchases to use it here.";
    case "7":
    case "13":
      return "This store subscription belongs to another JustNoted account. Sign in to that account to use it.";
    case "3":
      return "Purchases aren't allowed on this device (check Screen Time or parental controls).";
    case "5":
      return "Scribe isn't available to buy right now. Try again later.";
    case "10":
    case "35":
      return "No connection to the store. Check your internet and try again.";
    case "2":
      return "The store had a problem. Try again in a moment.";
    case "15":
      return "A purchase is already in progress.";
    case "23":
    case "11":
      return "In-app purchase isn't set up correctly in this build.";
    default:
      return "The purchase didn't go through. You haven't been charged. Try again.";
  }
}

/** The auto-renewal small print (App Store guideline 3.1.2). */
export function renewalTerms(platform: Platform): string {
  const account = platform === "ios" ? "Apple Account" : "Google Play account";
  const where = platform === "ios" ? "in Settings › your name › Subscriptions" : "in the Play Store › Payments & subscriptions";
  return (
    `Payment is charged to your ${account} when you confirm. The subscription renews automatically at the same price ` +
    `unless you cancel at least 24 hours before the end of the period. Manage or cancel it ${where}. ` +
    `If you cancel, you keep Scribe until the end of the period you've paid for.`
  );
}

/** "per month" / "per year". */
export function perInterval(interval: "month" | "year"): string {
  return interval === "year" ? "per year" : "per month";
}

/** The yearly saving against twelve months, as "Save 17%" (null when it isn't a saving). */
export function yearlySaving(monthly: number | null | undefined, yearly: number | null | undefined): string | null {
  if (!monthly || !yearly || monthly <= 0) return null;
  const pct = Math.round((1 - yearly / (monthly * 12)) * 100);
  return pct >= 1 ? `Save ${pct}%` : null;
}

/** The Scribe screen's feature list: the web's PLANS.scribe.highlights (src/lib/plans.ts; a test keeps them equal). */
export const SCRIBE_FEATURES = [
  "Everything in Draft",
  "Unlimited notebooks",
  "Live collaboration: share notes others can edit",
  "60 or 90-day trash recovery",
  "200 versions of history per note",
  "Date range filter in version history",
];

/** What the result of a restore says. */
export function restoreMessage(status: BillingStatusLike | null): { title: string; message: string } {
  if (status?.tier === "scribe" && (status.owner === "app_store" || status.owner === "play_store")) {
    return { title: "Purchases restored", message: "Scribe is on for this account." };
  }
  if (status?.tier === "scribe") return { title: "You already have Scribe", message: "Nothing to restore." };
  return { title: "Nothing to restore", message: "There's no Scribe subscription on this store account for this JustNoted account." };
}
