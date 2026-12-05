import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/no-conflicts";
import { seededAccounts, signIn } from "./fixtures/auth";
import { makeSharedNote, serverNote, SHARED_BODY } from "./fixtures/collab";
import { existsSync } from "node:fs";
import { EDITOR_HTML, openPhone } from "./fixtures/phone";

// A shared note's title while two people are in it (title-sync.ts): a rename
// shows for the other person live (title field and their notes list), it is
// what the server has after a refresh, and the other person's body edits never
// put back the title they opened with (a collaborator's save used to carry it).
//
// A owns the note, B can edit it (the /n/ link opens it in B's app).

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3050";
const editorIn = (scope: Page | Locator) => scope.locator(".ProseMirror").first();

async function openAsOwner(page: Page, id: string) {
  await page.goto(`${BASE_URL}/`);
  await expect(page.getByRole("heading", { name: "All Notes" })).toBeVisible();
  await page.locator(`[data-note-card="${id}"]`).click();
  await expect(editorIn(page)).toContainText(SHARED_BODY);
  return page.locator("textarea[data-note-title]");
}

/** B opens it from their Shared list, as in the app (the list then shows it too). */
async function openAsRecipient(page: Page, shortcode: string, title: string) {
  await page.goto(`${BASE_URL}/`);
  await showSharedList(page);
  await page.locator("h3", { hasText: title }).click({ timeout: 30_000 });
  const view = page.locator('main[aria-label="Shared note"]');
  await expect(editorIn(view)).toContainText(SHARED_BODY);
  void shortcode;
  return { view, title: view.locator("textarea").first() };
}

/** B's sidebar on the Shared list (where the notes shared with B are); the app may already show it. */
async function showSharedList(page: Page) {
  await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
  if (await page.getByRole("heading", { name: "Shared", level: 2 }).isVisible()) return;
  await page.getByRole("button", { name: "Shared", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Shared", level: 2 })).toBeVisible();
}

async function retitle(field: Locator, title: string) {
  await field.click();
  await field.press("Control+a");
  await field.pressSequentially(title, { delay: 15 });
}

async function typeAtEnd(page: Page, scope: Page | Locator, text: string) {
  await editorIn(scope).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

test.describe("a shared note's title, live", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");
  test.setTimeout(120_000);

  test("renames reach the other person live, survive a refresh, and body edits don't undo them", async ({ page, browser }) => {
    const [a, b] = seededAccounts();
    const { id, shortcode, title: original } = await makeSharedNote(a, b);
    await signIn(page, a);
    const titleA = await openAsOwner(page, id);
    await expect(titleA).toHaveValue(original);

    const ctxB = await browser.newContext();
    await signIn(ctxB, b);
    const pageB = await ctxB.newPage();
    const { view: viewB, title: titleB } = await openAsRecipient(pageB, shortcode, original);
    await expect(titleB).toHaveValue(original);

    // Both are in the room: a body edit each way arrives.
    const ping = `ping-${Date.now()}`;
    await typeAtEnd(page, page, ` ${ping}`);
    await expect(editorIn(viewB)).toContainText(ping, { timeout: 20_000 });
    const pong = `pong-${Date.now()}`;
    await typeAtEnd(pageB, viewB, ` ${pong}`);
    await expect(editorIn(page)).toContainText(pong, { timeout: 20_000 });

    // Owner renames: B's title field and B's Shared list follow while A types.
    const byA = `Renamed by owner ${Date.now() % 100000}`;
    await retitle(titleA, byA);
    await expect(titleB).toHaveValue(byA, { timeout: 10_000 });
    await expect(pageB.locator("h3", { hasText: byA })).toBeVisible({ timeout: 10_000 });
    await titleA.blur(); // the owner's rename saves on blur
    await expect.poll(async () => (await serverNote(id)).title, { timeout: 15_000 }).toBe(byA);

    // B edits the body: the save must not put back the title B opened with.
    const afterRename = `after-rename-${Date.now()}`;
    await typeAtEnd(pageB, viewB, ` ${afterRename}`);
    await expect.poll(async () => (await serverNote(id)).content, { timeout: 20_000 }).toContain(afterRename);
    await pageB.waitForTimeout(2500); // any later save of B's has landed
    expect((await serverNote(id)).title).toBe(byA);

    // B renames: A's title field and A's notes list follow.
    const byB = `Renamed by editor ${Date.now() % 100000}`;
    await retitle(titleB, byB);
    await expect(titleA).toHaveValue(byB, { timeout: 10_000 });
    await expect(page.locator(`[data-note-card="${id}"]`)).toContainText(byB, { timeout: 10_000 });
    await expect.poll(async () => (await serverNote(id)).title, { timeout: 15_000 }).toBe(byB);

    // A edits the body and blurs the title untouched: B's title stays.
    const fromA = `from-owner-${Date.now()}`;
    await typeAtEnd(page, page, ` ${fromA}`);
    await expect.poll(async () => (await serverNote(id)).content, { timeout: 20_000 }).toContain(fromA);
    await page.waitForTimeout(2500);
    expect((await serverNote(id)).title).toBe(byB);

    // After a refresh both open with B's title (and B's list has it).
    const titleA2 = await openAsOwner(page, id);
    await expect(titleA2).toHaveValue(byB);
    await expect(page.locator(`[data-note-card="${id}"]`)).toContainText(byB);
    const { title: titleB2 } = await openAsRecipient(pageB, shortcode, byB);
    await expect(titleB2).toHaveValue(byB);

    // And a rename after the refresh still goes live (the room was re-joined).
    const again = `Again ${Date.now() % 100000}`;
    await retitle(titleB2, again);
    await expect(titleA2).toHaveValue(again, { timeout: 10_000 });
    await ctxB.close();
  });

  test("phone ↔ web: a rename in either reaches the other live; the phone's body saves keep the title", async ({ page }) => {
    test.skip(!existsSync(EDITOR_HTML), "build the app's editor first (npm run build:editor)");
    const [a, b] = seededAccounts();
    const { id, shortcode, title: original } = await makeSharedNote(a, b);
    await signIn(page, a);
    const titleA = await openAsOwner(page, id);
    const phone = await openPhone(b, id, shortcode, SHARED_BODY);
    try {
      // Both in the room: the web's body edit reaches the phone.
      const ping = `ping-${Date.now()}`;
      await typeAtEnd(page, page, ` ${ping}`);
      await expect.poll(() => phone.text(), { timeout: 20_000 }).toContain(ping);

      // Web → phone, live.
      const byWeb = `Web title ${Date.now() % 100000}`;
      await retitle(titleA, byWeb);
      await expect.poll(() => phone.titles.at(-1), { timeout: 10_000 }).toBe(byWeb);
      await titleA.blur();
      await expect.poll(async () => (await serverNote(id)).title, { timeout: 15_000 }).toBe(byWeb);

      // The phone edits the body: its save leaves the title alone.
      const fromPhone = `from-phone-${Date.now()}`;
      await phone.page.locator(".ProseMirror").first().click();
      await phone.page.keyboard.press("Control+End");
      await phone.page.keyboard.type(` ${fromPhone}`);
      await expect.poll(async () => (await serverNote(id)).content, { timeout: 20_000 }).toContain(fromPhone);
      expect((await serverNote(id)).title).toBe(byWeb);

      // Phone → web, live (the app's title field: the owner's phone sends the same message).
      const byPhone = `Phone title ${Date.now() % 100000}`;
      await phone.rename(byPhone);
      await expect(titleA).toHaveValue(byPhone, { timeout: 10_000 });
      await expect(page.locator(`[data-note-card="${id}"]`)).toContainText(byPhone, { timeout: 10_000 });
    } finally {
      await phone.close();
    }
    void original;
  });
});
