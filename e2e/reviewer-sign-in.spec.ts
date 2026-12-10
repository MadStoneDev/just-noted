import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { adminClient, anonKey, hasAdminEnv, supabaseUrl, TEST_EMAIL_DOMAIN } from "./fixtures/admin";
import { E2E_REVIEW_CODE, E2E_REVIEW_EMAIL } from "./fixtures/env";
import { SAMPLE, seedReviewAccount } from "../scripts/lib/review-seed.mjs";

// Store reviewer sign-in (src/lib/review-login.ts) end to end against the
// local stack. The test server runs with REVIEW_LOGIN_EMAILS /
// REVIEW_LOGIN_CODE from e2e/fixtures/env.ts. Local GoTrue sends real auth
// mail to Mailpit, so "an email was / wasn't sent" is checked there.
//
// The "feature off when an env var is empty" cases are unit tests
// (src/lib/review-login.test.ts, get-access/actions.test.ts, the hook's
// route.test.ts): the server's env is fixed for a run.

const MAILPIT = process.env.E2E_MAILPIT_URL || "http://127.0.0.1:54324";

test.skip(!hasAdminEnv(), "needs the local Supabase (.env.e2e)");
test.describe.configure({ mode: "serial" });

async function mailTo(address: string): Promise<{ ID: string }[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
  if (!res.ok) throw new Error(`Mailpit search ${res.status}`);
  return ((await res.json()).messages ?? []) as { ID: string }[];
}

async function emailedCode(address: string): Promise<string> {
  let id = "";
  await expect
    .poll(async () => ((id = (await mailTo(address))[0]?.ID ?? ""), id), { timeout: 20_000, message: `no email to ${address}` })
    .not.toBe("");
  const msg = await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();
  const m = String(msg.Text || msg.HTML).match(/\b(\d{6})\b/);
  if (!m) throw new Error("no 6-digit code in the email");
  return m[1];
}

async function startSignIn(page: Page, email: string) {
  await page.goto("/get-access");
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByRole("button", { name: "Continue with Email" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
}

async function expectSignedIn(page: Page) {
  await page.waitForURL((u) => u.pathname === "/", { timeout: 30_000 });
  await expect(page.locator('button[aria-label="Account"]').first()).toBeVisible({ timeout: 30_000 });
}

const created: string[] = [];
test.afterAll(async () => {
  const admin = adminClient();
  for (const id of created) await admin.auth.admin.deleteUser(id).catch(() => {});
});

test("seed script: creates the demo account, and re-running resets the sample content", async () => {
  const admin = adminClient();
  const first = await seedReviewAccount(admin, E2E_REVIEW_EMAIL);
  created.push(first.userId);
  // The reviewer changes things...
  await admin.from("notes").update({ content: "changed by the reviewer" }).eq("author", first.userId);
  await admin.from("notes").insert({ author: first.userId, title: "Reviewer's note", content: "x", content_format: "markdown" });
  await admin.from("tags").insert({ owner: first.userId, name: "extra" });

  const again = await seedReviewAccount(admin, E2E_REVIEW_EMAIL);
  expect(again.userId).toBe(first.userId);
  const { data: notes } = await admin.from("notes").select("title, content, notebook_id").eq("author", first.userId);
  expect(notes!.map((n) => n.title).sort()).toEqual(SAMPLE.notes.map((n) => n.title).sort());
  expect(notes!.some((n) => n.content === "changed by the reviewer")).toBe(false);
  expect(notes!.filter((n) => n.notebook_id === again.notebookId)).toHaveLength(1);
  const { data: tags } = await admin.from("tags").select("name").eq("owner", first.userId);
  expect(tags!.map((t) => t.name)).toEqual([SAMPLE.tag.name]);
  const { data: nbs } = await admin.from("notebooks").select("name").eq("owner", first.userId);
  expect(nbs!.map((n) => n.name)).toEqual([SAMPLE.notebook.name]);
  const { data: subs } = await admin.from("subscriptions").select("user_id").eq("user_id", first.userId);
  expect(subs).toHaveLength(0); // Draft
});

test("web: the reviewer signs in with the review code, and no email is sent", async ({ page }) => {
  const before = (await mailTo(E2E_REVIEW_EMAIL)).length;
  await startSignIn(page, "App-Review@E2E.justnoted.test"); // any case
  await page.getByRole("button", { name: "Have a review code?" }).click();
  await page.getByLabel("Review code").fill(E2E_REVIEW_CODE);
  await page.getByRole("button", { name: "Sign in with review code" }).click();
  await expectSignedIn(page);
  await expect(page.getByText(SAMPLE.notes[0].title).first()).toBeVisible({ timeout: 30_000 });
  // Give a stray email time to arrive before checking none did.
  await page.waitForTimeout(1500);
  expect((await mailTo(E2E_REVIEW_EMAIL)).length).toBe(before);
});

test("web: a wrong review code doesn't sign in", async ({ page }) => {
  await startSignIn(page, E2E_REVIEW_EMAIL);
  await page.getByRole("button", { name: "Have a review code?" }).click();
  await page.getByLabel("Review code").fill(E2E_REVIEW_CODE + "x");
  await page.getByRole("button", { name: "Sign in with review code" }).click();
  await expect(page.getByText("That code isn't right. Double-check and try again.")).toBeVisible();
  await expect(page).toHaveURL(/\/get-access/);
});

test("web: the review code does nothing for another address, which gets a real emailed code", async ({ page }) => {
  const email = `review-other-${Date.now()}@${TEST_EMAIL_DOMAIN}`;
  await startSignIn(page, email);
  const code = await emailedCode(email); // a real email was sent

  // The review code is refused for this address...
  await page.getByRole("button", { name: "Have a review code?" }).click();
  await page.getByLabel("Review code").fill(E2E_REVIEW_CODE);
  await page.getByRole("button", { name: "Sign in with review code" }).click();
  await expect(page.getByText("That code isn't right. Double-check and try again.")).toBeVisible();

  // ...and the emailed code works as always (typed into the code boxes).
  await page.locator('input[inputmode="numeric"]').first().fill(code);
  await expectSignedIn(page);
  const { data } = await adminClient().auth.admin.listUsers({ perPage: 1000 });
  const user = data.users.find((u) => u.email === email);
  if (user) created.push(user.id);
});

test("app endpoint: returns a working session for the reviewer, and 400 for everyone else", async ({ request }) => {
  const ok = await request.post("/api/auth/review-sign-in", { data: { email: E2E_REVIEW_EMAIL, code: E2E_REVIEW_CODE } });
  expect(ok.status()).toBe(200);
  const { access_token, refresh_token } = await ok.json();
  expect(typeof refresh_token).toBe("string");
  const anon = createClient(supabaseUrl()!, anonKey()!, { auth: { persistSession: false } });
  const { data: who } = await anon.auth.getUser(access_token);
  expect(who.user?.email).toBe(E2E_REVIEW_EMAIL);

  // The session reads the reviewer's notes through the app's own API.
  const notes = await request.get("/api/v1/notes", { headers: { authorization: `Bearer ${access_token}` } });
  expect(notes.status()).toBe(200);
  expect(JSON.stringify(await notes.json())).toContain(SAMPLE.notes[0].title);

  for (const data of [
    { email: E2E_REVIEW_EMAIL, code: "wrong-code-wrong-code" },
    { email: `someone@${TEST_EMAIL_DOMAIN}`, code: E2E_REVIEW_CODE },
  ]) {
    const r = await request.post("/api/auth/review-sign-in", { data });
    expect(r.status()).toBe(400);
    expect(await r.json()).toEqual({ error: "That code isn't right. Double-check and try again." });
  }
});
