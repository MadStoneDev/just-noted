import { test, expect } from "./fixtures/no-conflicts";
import { mintSession, seededAccounts, signIn, type SeededAccount } from "./fixtures/auth";
import { adminClient, TEST_EMAIL_DOMAIN } from "./fixtures/admin";
import { api } from "./fixtures/phone";

// Milestone (f): Scribe from several sources, against the real server.
//
//   (1) the paywall guard: a comped account and a Draft account, as the app asks
//   (2) a plan owned by Google Play (as the RevenueCat webhook writes it): the
//       web shows "Billed through Google Play", no Stripe portal and no
//       checkout; the app gets no buy button on either platform
//   (3) "paid is paid": the store lapses while a comp is active → still Scribe
//
// Uses its own throwaway account, so the seeded ones keep their plans.

test.describe.configure({ mode: "serial" });

let tmp: SeededAccount | null = null;

test.beforeAll(async () => {
  const email = `e2e-billing-${Date.now()}@${TEST_EMAIL_DOMAIN}`;
  const { data, error } = await adminClient().auth.admin.createUser({ email, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
  const handle = `e2ebill${Date.now() % 1e8}`;
  await adminClient().from("authors").upsert({ id: data.user.id, username: handle });
  tmp = { label: "billing", id: data.user.id, email, handle };
});

test.afterAll(async () => {
  if (tmp) await adminClient().auth.admin.deleteUser(tmp.id).catch(() => {});
});

async function giveStorePlan(userId: string, periodEnd: string, status = "active") {
  const db = adminClient();
  const tier = status === "expired" ? "draft" : "scribe";
  const { error: e1 } = await db.from("subscription_sources").upsert(
    { user_id: userId, source: "play_store", tier, status, period_end: periodEnd, will_renew: true, product_id: "scribe:monthly", external_customer_id: userId, updated_at: new Date().toISOString() },
    { onConflict: "user_id,source" },
  );
  if (e1) throw new Error(e1.message);
}

test.describe("paywall guard (/api/v1/billing/status)", () => {
  test.skip(() => seededAccounts().length < 1, "needs a seeded account");

  test("a comped account is never offered a purchase; a Draft one only when IAP is on", async () => {
    const [a] = seededAccounts();
    const ta = (await mintSession(a)).accessToken;
    const s = await api(ta, "GET", "/billing/status?platform=android");
    expect(s.status).toBe(200);
    expect(s.json).toMatchObject({ tier: "scribe", owner: "manual", canPurchase: false, block: "already_scribe" });

    const t = (await mintSession(tmp!)).accessToken;
    const cfg = await (await fetch(`${process.env.E2E_BASE_URL || "http://localhost:3050"}/api/v1/config`)).json();
    for (const platform of ["ios", "android"] as const) {
      const d = await api(t, "GET", `/billing/status?platform=${platform}`);
      expect(d.json).toMatchObject({ tier: "draft", canPurchase: cfg.iap[platform], iap: cfg.iap[platform] });
    }
    expect((await api("bad-token", "GET", "/billing/status?platform=ios")).status).toBe(401);
  });
});

test.describe("a plan bought on Google Play", () => {
  test.skip(() => seededAccounts().length < 1, "needs the E2E env");

  test("the web shows it as billed by Google Play, with no portal or checkout; the app offers no purchase", async ({ page }) => {
    const user = tmp!;
    const future = new Date(Date.now() + 30 * 86400000).toISOString();
    await giveStorePlan(user.id, future);
    // The server recomputes the plan (what the webhook does after writing the row).
    const t = (await mintSession(user)).accessToken;
    const sync = await api(t, "POST", "/billing/sync", { platform: "android" });
    // Without RevenueCat keys the server recomputes from the rows it has.
    expect(sync.status).toBe(200);
    expect(sync.json).toMatchObject({ tier: "scribe", owner: "play_store", canPurchase: false, block: "already_scribe" });
    const ios = await api(t, "GET", "/billing/status?platform=ios");
    expect(ios.json).toMatchObject({ tier: "scribe", owner: "play_store", canPurchase: false });

    const { data: row } = await adminClient().from("subscriptions").select("tier, plan_source").eq("user_id", user.id).single();
    expect(row).toMatchObject({ tier: "scribe", plan_source: "play_store" });

    await signIn(page, user);
    await page.goto("/settings?section=Plan%20%26%20usage");
    await expect(page.getByText("Billed through Google Play").first()).toBeVisible();
    await expect(page.getByTestId("billing-store-badge")).toHaveText("Google Play");
    await expect(page.getByTestId("billing-store-manage")).toContainText("Cancelling keeps Scribe");
    await expect(page.getByRole("button", { name: "Manage", exact: true })).toHaveCount(0);

    await page.goto("/pricing");
    await expect(page.getByText("Billed through Google Play").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Upgrade to Scribe" })).toHaveCount(0);
  });

  test("paid is paid: the store plan lapses while a comp is active → still Scribe", async () => {
    const user = tmp!;
    const db = adminClient();
    await giveStorePlan(user.id, new Date(Date.now() + 30 * 86400000).toISOString());
    await db.from("subscription_sources").upsert(
      { user_id: user.id, source: "manual", tier: "scribe", status: "active", updated_at: new Date().toISOString() },
      { onConflict: "user_id,source" },
    );
    const t = (await mintSession(user)).accessToken;
    expect((await api(t, "POST", "/billing/sync", { platform: "android" })).json).toMatchObject({ tier: "scribe" });

    await giveStorePlan(user.id, new Date(Date.now() - 86400000).toISOString(), "expired");
    const after = await api(t, "POST", "/billing/sync", { platform: "android" });
    expect(after.json).toMatchObject({ tier: "scribe", owner: "manual" });

    // Comp removed too → Draft.
    await db.from("subscription_sources").update({ tier: "draft", status: "revoked" }).eq("user_id", user.id).eq("source", "manual");
    expect((await api(t, "POST", "/billing/sync", { platform: "android" })).json).toMatchObject({ tier: "draft" });
  });
});
