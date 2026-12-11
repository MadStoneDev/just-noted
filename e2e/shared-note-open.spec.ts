import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/no-conflicts";
import { seededAccounts, seedState, signIn } from "./fixtures/auth";
import { adminClient } from "./fixtures/admin";
import { makeSharedNote, SHARED_BODY } from "./fixtures/collab";

// Opening a shared note you can access:
//   - never shows "Can't access note" on the way in: a page load at its /n/
//     link (even with another note remembered as the last shared one, here
//     another account's on this device), and a reload at "/" that restores it;
//   - from a "Note shared with you" notification: the rail and sidebar switch
//     to Shared, the note opens and its row (and only its row) is highlighted;
//   - the Shared list still loads when a navigation runs while its fetch is
//     out on a slow server. Next.js never answers a server action that a
//     navigation overtakes, and the list used to spin forever: Shared pushed
//     "/" from a /n/ page (4 of 10 runs hung before useRetryAfterNavigation).
//     Since the rail redesign Shared leaves /n/ alone, and this sequence no
//     longer hangs even without the fix, so it guards the flow, not the race;
//     the retry itself is unit-tested (use-retry-after-navigation.test.tsx).
//     Its waits are long on purpose. Next.js runs server actions one at a time
//     and a navigation commits only once the queue drains, so with every action
//     held 1.5 s the note shows after 1.5 s × the actions queued ahead of it.
//     That count grows with what earlier specs left in B's account (a restored
//     own note whose collab editor saves on connect, its share status, tags), so
//     in the full suite it took ~25 s, past the old 20 s wait. A hang never loads.

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3050";

/** Records whether "Can't access note" is ever in the DOM, from the first paint. */
async function watchForAccessError(page: Page) {
  await page.addInitScript(() => {
    (window as any).__accessErrorSeen = false;
    const check = () => {
      if (document.body?.innerText?.includes("Can't access note")) (window as any).__accessErrorSeen = true;
    };
    new MutationObserver(check).observe(document, { childList: true, subtree: true, characterData: true });
  });
}
const accessErrorSeen = (page: Page) => page.evaluate(() => (window as any).__accessErrorSeen as boolean);

test("the Shared list loads when a navigation overtakes its fetch on a slow server", async ({ page }) => {
  test.setTimeout(150_000);
  test.skip(seededAccounts().length < 2, "needs 2 seeded accounts");
  const [a, b] = seededAccounts();
  const { shortcode, title } = await makeSharedNote(a, b);
  await signIn(page, b);
  await page.goto(`${BASE_URL}/`);
  const rail = page.getByRole("navigation", { name: "Main" });
  await rail.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "All Notes", level: 2 })).toBeVisible();
  // Every server action now takes 1.5 s, so the list's fetch is still out when
  // the navigation below starts.
  const isAction = (r: { method(): string; headers(): Record<string, string> }) =>
    r.method() === "POST" && !!r.headers()["next-action"];
  await page.route("**/*", async (route) => {
    if (isAction(route.request())) await new Promise((res) => setTimeout(res, 1500));
    await route.fallback();
  });
  // An action in flight: the Shared list's fetch (then back to Notes).
  const out = page.waitForRequest(isAction, { timeout: 15_000 });
  await rail.getByRole("button", { name: "Shared", exact: true }).click();
  await out;
  await rail.getByRole("button", { name: "Notes", exact: true }).click();
  // Navigate, then show Shared at once (the order Shared used to use on a /n/
  // page): the list's new fetch is dispatched while the navigation runs.
  await page.evaluate((sc) => {
    (window as any).next.router.push(`/n/${sc}`);
    (document.querySelector('nav[aria-label="Main"] button[aria-label="Shared"]') as HTMLButtonElement).click();
  }, shortcode);
  await expect(page.getByRole("heading", { name: "Shared", level: 2 })).toBeVisible();
  await expect(page.locator('main[aria-label="Shared note"]').locator(".ProseMirror").first()).toContainText(SHARED_BODY, { timeout: 60_000 });
  // Once loaded, the list may switch to the tab holding a note open in the
  // editor; the note shared with B is under With me.
  await expect(async () => {
    await page.getByRole("button", { name: /^With me/ }).click();
    await expect(page.locator("h3", { hasText: title })).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
});

test.describe("shared note open", () => {
  test.skip(() => !seedState()?.sharedNote, "needs the seeded A→B share");

  test("no 'Can't access note' flash when B loads a note shared with them", async ({ page }) => {
    const [, b] = seededAccounts();
    const { shortcode } = seedState()!.sharedNote!;
    await signIn(page, b);
    await watchForAccessError(page);
    // Another account's last shared note is remembered on this device.
    await page.addInitScript((other) => {
      try {
        if (sessionStorage.getItem("__e2e_last_shared")) return;
        localStorage.setItem("jn_account_place", JSON.stringify({ [other]: { shared: "zzzzzzzz" } }));
        sessionStorage.setItem("__e2e_last_shared", "1");
      } catch {}
    }, seededAccounts()[0].id);

    await page.goto(`${BASE_URL}/n/${shortcode}`);
    const view = page.locator('main[aria-label="Shared note"]');
    await expect(view).toContainText("Shared with B for collaboration specs.");
    expect(await accessErrorSeen(page)).toBe(false);

    // Reload at "/": the app restores the last open shared note.
    await page.goto(`${BASE_URL}/`);
    await expect(view).toContainText("Shared with B for collaboration specs.");
    expect(await accessErrorSeen(page)).toBe(false);
  });

  test("a 'Note shared with you' notification opens the note under Shared, highlighted", async ({ page }) => {
    const [a, b] = seededAccounts();
    const { shortcode, noteId } = seedState()!.sharedNote!;
    const { data: notif, error } = await adminClient()
      .from("notifications")
      .insert({
        user_id: b.id,
        type: "shared_with_me",
        note_id: noteId,
        data: { actorName: a.handle, noteTitle: "E2E shared note", shortcode },
      })
      .select("id")
      .single();
    if (error) throw new Error(`notification seed: ${error.message}`);

    try {
      await signIn(page, b);
      // Start on the Notes rail with the shared note closed (nothing remembered).
      await page.addInitScript(() => {
        try {
          if (sessionStorage.getItem("__e2e_rail_set")) return;
          localStorage.setItem("jn_account_place", JSON.stringify({}));
          sessionStorage.setItem("__e2e_rail_set", "1");
        } catch {}
      });
      await page.goto(`${BASE_URL}/`);
      await expect(page.locator('main[aria-label="Note editor"]')).toBeVisible();

      await page.getByRole("button", { name: /notifications/i }).first().click();
      await page.getByText("Note shared with you").first().click();

      await expect(page).toHaveURL(new RegExp(`/n/${shortcode}$`));
      await expect(page.locator('main[aria-label="Shared note"]')).toContainText("Shared with B for collaboration specs.");
      const active = page.locator('[data-shared-shortcode][data-active="true"]');
      await expect(active).toHaveCount(1);
      await expect(active).toHaveAttribute("data-shared-shortcode", shortcode);
      await expect(active).toBeVisible();
    } finally {
      await adminClient().from("notifications").delete().eq("id", notif.id);
    }
  });
});
