import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  fmtDate,
  paywallMode,
  planModel,
  playManageUrl,
  purchaseErrorMessage,
  renewalTerms,
  restoreMessage,
  SCRIBE_FEATURES,
  yearlySaving,
  type BillingStatusLike,
} from "./billing-rules";

const PKG = "com.madstonedev.justnoted";
const plan = (p: Partial<BillingStatusLike["plan"]> = {}) => ({ interval: null, productId: null, periodEnd: null, willRenew: null, compUntil: null, billingIssue: false, ...p });
const status = (s: Partial<BillingStatusLike>): BillingStatusLike => ({ tier: "draft", owner: "stripe", canPurchase: false, block: null, iap: true, plan: plan(), ...s });

describe("planModel: what each kind of subscriber sees (PLAN.md §5)", () => {
  it("Draft with purchase allowed: Get Scribe", () => {
    const m = planModel(status({ canPurchase: true }), "android", PKG);
    expect(m).toMatchObject({ title: "Draft (free)", showUpgrade: true, manage: { kind: "none" } });
  });

  it("Draft with in-app purchase off: no upgrade, no mention of buying", () => {
    const m = planModel(status({ block: "iap_off" }), "ios", PKG);
    expect(m.showUpgrade).toBe(false);
    expect(m.lines.join(" ")).not.toMatch(/buy|upgrade|price|website/i);
  });

  it("Play subscriber on Android: monthly, renew date, manage in Google Play", () => {
    const m = planModel(
      status({ tier: "scribe", owner: "play_store", block: "already_scribe", plan: plan({ interval: "month", productId: "justnoted_scribe:monthly", periodEnd: "2027-01-04T00:00:00Z", willRenew: true }) }),
      "android",
      PKG,
    );
    expect(m.title).toBe("Scribe");
    expect(m.lines).toEqual(["Monthly, billed through Google Play.", "Renews 4 Jan 2027."]);
    expect(m.manage).toEqual({ kind: "play_store", url: `https://play.google.com/store/account/subscriptions?sku=justnoted_scribe&package=${PKG}` });
    expect(m.manageLabel).toBe("Manage in Google Play");
    expect(m.showUpgrade).toBe(false);
  });

  it("App Store subscriber on iPhone: billed through the App Store, manage in the App Store", () => {
    const m = planModel(
      status({ tier: "scribe", owner: "app_store", block: "already_scribe", plan: plan({ interval: "year", productId: "justnoted_scribe_yearly", periodEnd: "2027-12-16T00:00:00Z", willRenew: true }) }),
      "ios",
      PKG,
    );
    expect(m.title).toBe("Scribe");
    expect(m.lines).toEqual(["Yearly, billed through the App Store.", "Renews 16 Dec 2027."]);
    expect(m.manage).toEqual({ kind: "app_store", url: "https://apps.apple.com/account/subscriptions" });
    expect(m.manageLabel).toBe("Manage in the App Store");
    expect(m.otherPlatformNote).toBeNull();
    expect(m.showUpgrade).toBe(false);
    expect(m.warning).toBeNull();
  });

  it("App Store subscriber with a failed renewal: Apple payment warning", () => {
    const m = planModel(status({ tier: "scribe", owner: "app_store", plan: plan({ interval: "month", billingIssue: true }) }), "ios", PKG);
    expect(m.lines[0]).toBe("Monthly, billed through the App Store.");
    expect(m.warning).toMatch(/^Apple couldn't take the last payment/);
  });

  it("Draft on iPhone with purchase allowed: Get Scribe", () => {
    expect(planModel(status({ canPurchase: true }), "ios", PKG).showUpgrade).toBe(true);
  });

  it("cancelled: keeps Scribe until the period ends", () => {
    const m = planModel(status({ tier: "scribe", owner: "app_store", plan: plan({ interval: "year", periodEnd: "2027-06-30T00:00:00Z", willRenew: false }) }), "ios", PKG);
    expect(m.lines).toContain("Cancelled. Scribe until 30 Jun 2027, then Draft.");
    expect(m.manage.kind).toBe("app_store");
  });

  it("bought on iPhone, opened on Android: no manage button, a note to manage it on the iPhone", () => {
    const m = planModel(status({ tier: "scribe", owner: "app_store", plan: plan({ interval: "month", periodEnd: "2027-01-04T00:00:00Z", willRenew: true }) }), "android", PKG);
    expect(m.manage.kind).toBe("none");
    expect(m.otherPlatformNote).toMatch(/iPhone/);
    expect(m.showUpgrade).toBe(false);
  });

  it("web subscriber: billed through the website, no price, no link, no button", () => {
    const m = planModel(status({ tier: "scribe", owner: "stripe", plan: plan({ periodEnd: "2027-01-04T00:00:00Z", willRenew: true }) }), "ios", PKG);
    expect(m.lines).toEqual(["Billed through the JustNoted website.", "Renews 4 Jan 2027."]);
    expect(m.manage.kind).toBe("none");
    expect(m.manageLabel).toBeNull();
    expect(m.lines.join(" ")).not.toMatch(/A\$|\$|https?:/);
  });

  it("comped", () => {
    expect(planModel(status({ tier: "scribe", owner: "manual" }), "ios", PKG).lines).toEqual(["Complimentary. Nothing to pay or manage."]);
    expect(planModel(status({ tier: "scribe", owner: "manual", plan: plan({ compUntil: "2027-03-01T00:00:00Z" }) }), "ios", PKG).lines).toEqual(["Complimentary until 1 Mar 2027."]);
  });

  it("store billing problem shows a warning", () => {
    expect(planModel(status({ tier: "scribe", owner: "play_store", plan: plan({ billingIssue: true }) }), "android", PKG).warning).toMatch(/Google/);
  });
});

describe("paywallMode", () => {
  const buyable = status({ canPurchase: true });
  it("guests sign in first", () => {
    expect(paywallMode({ signedIn: false, online: true, status: buyable, storeReady: true })).toBe("sign_in");
  });
  it("Scribe from any source: owned, never a buy button", () => {
    expect(paywallMode({ signedIn: true, online: true, status: status({ tier: "scribe", owner: "stripe", block: "already_scribe" }), storeReady: true })).toBe("owned");
  });
  it("IAP off or store not ready: unavailable", () => {
    expect(paywallMode({ signedIn: true, online: true, status: status({ block: "iap_off" }), storeReady: true })).toBe("unavailable");
    expect(paywallMode({ signedIn: true, online: true, status: buyable, storeReady: false })).toBe("unavailable");
  });
  it("loading / offline before the server answers", () => {
    expect(paywallMode({ signedIn: true, online: true, status: null, storeReady: true })).toBe("loading");
    expect(paywallMode({ signedIn: true, online: false, status: null, storeReady: true })).toBe("offline");
  });
  it("billing issue on an existing subscription", () => {
    expect(paywallMode({ signedIn: true, online: true, status: status({ block: "billing_issue" }), storeReady: true })).toBe("billing_issue");
  });
  it("buy", () => {
    expect(paywallMode({ signedIn: true, online: true, status: buyable, storeReady: true })).toBe("buy");
  });
});

describe("purchase errors", () => {
  it("a cancel says nothing", () => {
    expect(purchaseErrorMessage("1")).toBeNull();
    expect(purchaseErrorMessage("0", true)).toBeNull();
  });
  it("another account's subscription, pending payment, network", () => {
    expect(purchaseErrorMessage("7")).toMatch(/another JustNoted account/);
    expect(purchaseErrorMessage("13")).toMatch(/another JustNoted account/);
    expect(purchaseErrorMessage("20")).toMatch(/pending/);
    expect(purchaseErrorMessage("10")).toMatch(/connection/);
    expect(purchaseErrorMessage("999")).toMatch(/haven't been charged/);
  });
});

describe("small print and helpers", () => {
  it("renewal terms name the right store and that cancelling keeps Scribe to the period end", () => {
    expect(renewalTerms("ios")).toMatch(/Apple Account/);
    expect(renewalTerms("android")).toMatch(/Google Play account/);
    expect(renewalTerms("android")).toMatch(/keep Scribe until the end of the period/);
  });
  it("yearly saving: A$6.99 × 12 vs A$69.99 → 17%", () => {
    expect(yearlySaving(6.99, 69.99)).toBe("Save 17%");
    expect(yearlySaving(null, 69.99)).toBeNull();
    expect(yearlySaving(7, 90)).toBeNull();
  });
  it("Play manage link from a subscription:base-plan id", () => {
    expect(playManageUrl("justnoted_scribe:yearly", PKG)).toContain("sku=justnoted_scribe&");
    expect(playManageUrl(null, PKG)).toContain("sku=justnoted_scribe&");
  });
  it("dates", () => {
    expect(fmtDate("2027-01-04T10:00:00Z")).toBe("4 Jan 2027");
    expect(fmtDate(null)).toBe("");
  });
  it("restore messages", () => {
    expect(restoreMessage(status({ tier: "scribe", owner: "play_store" })).title).toBe("Purchases restored");
    expect(restoreMessage(status({})).title).toBe("Nothing to restore");
  });
});

describe("the Scribe feature list matches the web's plan", () => {
  it("equals PLANS.scribe.highlights in src/lib/plans.ts", () => {
    const src = readFileSync(path.resolve(__dirname, "../../../../src/lib/plans.ts"), "utf8");
    const scribe = src.slice(src.indexOf("scribe: {"));
    const block = scribe.slice(scribe.indexOf("highlights: ["), scribe.indexOf("],", scribe.indexOf("highlights: [")));
    const items = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(SCRIBE_FEATURES).toEqual(items);
  });
});
