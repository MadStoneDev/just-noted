import { createClient } from "@supabase/supabase-js";
import { existsSync } from "node:fs";
import { colorForUser } from "../packages/core/src/collab-people";
import { test, expect } from "./fixtures/no-conflicts";
import { mintSession, seededAccounts, signIn, type SeededAccount } from "./fixtures/auth";
import { anonKey, supabaseUrl } from "./fixtures/admin";
import { makeSharedNote, SHARED_BODY } from "./fixtures/collab";
import { BASE_URL, EDITOR_HTML, PRIVATE_REALTIME, editorIn, openPhone } from "./fixtures/phone";

// The owner of a shared note on the website, as the others see them (0.5.9,
// found taking the store screenshots):
//   (1) the owner's editor announces them on the note's presence channel, as
//       a recipient's view does, so the app shows their avatar
//   (2) the owner's live caret carries their own name and colour (it read
//       "Someone" in another colour: the editor took the browser's local id
//       for the account's)
//   (3) the owner opening their own note's share link (/n/<shortcode>) lands
//       in the note, not on "Can't access note"

async function presenceOf(acc: SeededAccount, noteId: string) {
  const s = await mintSession(acc);
  const c = createClient(supabaseUrl()!, anonKey()!, { auth: { persistSession: false, autoRefreshToken: false } });
  await c.auth.setSession({ access_token: s.accessToken, refresh_token: s.refreshToken });
  await c.realtime.setAuth(s.accessToken);
  const ch = c.channel(`presence:${noteId}`, { config: { private: PRIVATE_REALTIME, presence: { key: acc.id } } });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("presence join timed out")), 15_000);
    // A presence listener before subscribing turns presence on for the channel.
    ch.on("presence", { event: "sync" }, () => {}).subscribe((st) => {
      if (st === "SUBSCRIBED") {
        clearTimeout(t);
        void ch.track({ handle: acc.handle, avatarUrl: null, lastActive: Date.now() });
        resolve();
      }
    });
  });
  return {
    handles: () => Object.values(ch.presenceState() as Record<string, { handle?: string }[]>).map((m) => m[0]?.handle ?? ""),
    keys: () => Object.keys(ch.presenceState()),
    close: () => c.removeAllChannels(),
  };
}

test.describe("the owner of a shared note on the website", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");
  test.setTimeout(120_000);

  test("announces their presence like a recipient, and sees the recipient's", async ({ page }) => {
    const [a, b] = seededAccounts();
    const { id } = await makeSharedNote(a, b);
    const recipient = await presenceOf(b, id);
    try {
      await signIn(page, a);
      await page.goto(`${BASE_URL}/`);
      await page.locator(`[data-note-card="${id}"]`).click();
      await expect(editorIn(page)).toContainText(SHARED_BODY);
      await expect.poll(() => recipient.keys(), { timeout: 20_000, message: "the owner joins the note's presence" }).toContain(a.id);
      expect(recipient.handles()).toContain(a.handle);
    } finally {
      await recipient.close();
    }
  });

  test("their live caret shows in the app with their name and colour", async ({ page }) => {
    test.skip(!existsSync(EDITOR_HTML), "build the app's editor first (npm run build:editor)");
    const [a, b] = seededAccounts();
    const { id, shortcode } = await makeSharedNote(a, b);
    await signIn(page, a);
    await page.goto(`${BASE_URL}/`);
    await page.locator(`[data-note-card="${id}"]`).click();
    await expect(editorIn(page)).toContainText(SHARED_BODY);
    const phone = await openPhone(b, id, shortcode, SHARED_BODY);
    try {
      await expect(editorIn(phone.page)).toContainText(SHARED_BODY, { timeout: 15_000 });
      await page.waitForTimeout(1500); // both bound to the doc
      await editorIn(page).click();
      await page.keyboard.press("Control+End");
      const caret = phone.page.locator(".ProseMirror-yjs-cursor");
      await expect(caret, "the owner's caret shows in the app").toHaveCount(1, { timeout: 10_000 });
      await expect(caret).toContainText(a.handle);
      const color = colorForUser(a.id).toLowerCase();
      expect((await caret.getAttribute("style"))?.toLowerCase(), "in the owner's colour").toContain(color);
    } finally {
      await phone.close();
    }
  });

  test("opening their own note's share link lands in the note", async ({ page }) => {
    const [a, b] = seededAccounts();
    const { id, shortcode, title } = await makeSharedNote(a, b);
    await signIn(page, a);
    await page.goto(`${BASE_URL}/n/${shortcode}`);
    await expect(editorIn(page), "the note opens in the owner's editor").toContainText(SHARED_BODY, { timeout: 30_000 });
    await expect(page.getByText("Can't access note")).toHaveCount(0);
    await expect(page.locator(`[data-note-card="${id}"]`)).toBeVisible();
    await expect(page.getByRole("textbox", { name: /title/i }).or(page.locator("textarea")).first()).toHaveValue(title);
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });
});
