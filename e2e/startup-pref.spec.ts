import { v4 as uuidv4 } from "uuid";
import { test, expect } from "./fixtures/no-conflicts";
import { signIn, type SeededAccount } from "./fixtures/auth";
import { adminClient, hasAdminEnv, purgeTestUser, TEST_EMAIL_DOMAIN } from "./fixtures/admin";

// Settings › Appearance › "When I open JustNoted" (the app has the same, read
// from the same user_settings row): "Reopen my last note" by default, or
// "Start fresh" with nothing open when the page loads.

let acc: SeededAccount | null = null;
const noteId = uuidv4();

test.describe("when I open JustNoted (web)", () => {
  test.skip(!hasAdminEnv(), "needs the service-role key in .env.e2e");

  test.beforeAll(async () => {
    const db = adminClient();
    const tag = Math.random().toString(16).slice(2, 8);
    const email = `e2e-open-${tag}@${TEST_EMAIL_DOMAIN}`;
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
    const handle = `e2eopen${tag}`;
    await db.from("authors").upsert({ id: data.user.id, username: handle });
    acc = { label: "Open", id: data.user.id, email, handle };
    const { error: nErr } = await db.from("notes").insert({
      id: noteId,
      author: acc.id,
      title: "Startup e2e",
      content: "Reopen me",
      content_format: "markdown",
    });
    if (nErr) throw nErr;
  });

  test.afterAll(async () => {
    if (acc) await purgeTestUser(acc.id);
  });

  test("reopens the last note by default; Start fresh opens nothing; saved to the account", async ({ page }) => {
    await signIn(page, acc!);
    await page.goto("/");
    // The note opens in the editor (not just its preview in the sidebar).
    await expect(page.locator(".ProseMirror").first()).toContainText("Reopen me");

    await page.goto("/settings");
    // The cookie banner sits over the lower half of Settings.
    await page.getByRole("button", { name: "Decline" }).first().click({ timeout: 5_000 }).catch(() => {});
    const group = page.getByTestId("startup-pref");
    await expect(group.getByRole("radio", { name: /Reopen my last note/ })).toHaveAttribute("aria-checked", "true");
    await group.getByRole("radio", { name: /Start fresh/ }).click();
    await expect(group.getByRole("radio", { name: /Start fresh/ })).toHaveAttribute("aria-checked", "true");

    // Saved per account (the app reads the same row).
    await expect
      .poll(async () => {
        const { data } = await adminClient().from("user_settings").select("settings").eq("user_id", acc!.id).maybeSingle();
        return (data as { settings?: { startup?: { onOpen?: string } } } | null)?.settings?.startup?.onOpen;
      })
      .toBe("fresh");

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Nothing open yet" })).toBeVisible();
    await expect(page.locator(".ProseMirror")).toHaveCount(0);

    // Opening a note still works, and switching back restores reopening.
    await page.goto("/settings");
    await page.getByTestId("startup-pref").getByRole("radio", { name: /Reopen my last note/ }).click();
    await expect(page.getByTestId("startup-pref").getByRole("radio", { name: /Reopen my last note/ })).toHaveAttribute("aria-checked", "true");
    await page.goto("/");
    await expect(page.locator(".ProseMirror").first()).toContainText("Reopen me");
  });
});
