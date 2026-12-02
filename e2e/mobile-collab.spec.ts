import type { Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { test, expect } from "./fixtures/no-conflicts";
import { mintSession, seededAccounts, signIn, type SeededAccount } from "./fixtures/auth";
import { makeSharedNote, serverNote, SHARED_BODY } from "./fixtures/collab";
import { adminClient } from "./fixtures/admin";

// The app's side of milestone (e), against the real server: the website and
// the phone on one shared note.
//
// "The phone" is the app's WebView editor bundle (packages/editor-web/dist,
// what the app embeds) in its own browser context, with the app's side of the
// bridge played here exactly as apps/mobile/src/collab/collab-host.ts does it:
// the Yjs doc is loaded and saved through /api/v1/collab with the phone
// account's bearer token, and its own edits are saved with PATCH
// /api/v1/shared/:shortcode. The website is the owner's editor.
//
//   (1) web and phone edits merge live, both ways, within seconds; the
//       server's doc and content end up with both
//   (2) phone offline: it keeps typing, the web too; back online, both texts
//       merge, nothing doubled, and no conflicted copy anywhere
//   (3) the sharing API: share by email with a role, the recipient's list
//       shows it with its owner, the plan's editor rule, removing access

import { api, BASE_URL, EDITOR_HTML, editorIn, openPhone } from "./fixtures/phone";

async function openAsOwner(page: Page, id: string) {
  await page.goto(`${BASE_URL}/`);
  await expect(page.getByRole("heading", { name: "All Notes" })).toBeVisible();
  await page.locator(`[data-note-card="${id}"]`).click();
  await expect(editorIn(page)).toContainText(SHARED_BODY);
}

async function typeAtEnd(page: Page, text: string) {
  await editorIn(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text, { delay: 15 });
}

test.describe("web and phone on one shared note", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");
  test.skip(() => !existsSync(EDITOR_HTML), "build the app's editor first (npm run build:editor)");
  test.setTimeout(120_000);

  test("edits merge live both ways; the server keeps both", async ({ page }) => {
    const [a, b] = seededAccounts();
    const { id, shortcode } = await makeSharedNote(a, b);
    await signIn(page, a);
    await openAsOwner(page, id);
    const phone = await openPhone(b, id, shortcode, SHARED_BODY);
    try {
      await expect(editorIn(phone.page)).toContainText(SHARED_BODY, { timeout: 15_000 });
      await page.waitForTimeout(1500); // both bound to the doc

      const fromPhone = `phone-${Date.now()}`;
      await typeAtEnd(phone.page, ` ${fromPhone}`);
      await expect(editorIn(page), "the phone's typing reaches the web live").toContainText(fromPhone, { timeout: 5_000 });

      const fromWeb = `web-${Date.now()}`;
      await typeAtEnd(page, ` ${fromWeb}`);
      await expect(editorIn(phone.page), "the web's typing reaches the phone live").toContainText(fromWeb, { timeout: 5_000 });

      for (const t of [await phone.text(), await editorIn(page).innerText()]) {
        expect(t.split(SHARED_BODY).length - 1, "the body once, not twice").toBe(1);
      }
      await expect.poll(async () => (await serverNote(id)).doc ?? "", { timeout: 20_000 }).toContain(fromPhone);
      await expect.poll(async () => (await serverNote(id)).doc ?? "", { timeout: 20_000 }).toContain(fromWeb);
      await expect.poll(async () => (await serverNote(id)).content, { timeout: 20_000 }).toContain(fromPhone);
      await expect.poll(async () => (await serverNote(id)).content, { timeout: 20_000 }).toContain(fromWeb);
      expect(phone.saves.length, "the phone saved its own edit").toBeGreaterThan(0);
      expect(phone.saves.every((s) => s.status === 200)).toBe(true);
    } finally {
      await phone.close();
    }
  });

  test("phone offline: both sides keep typing, everything merges on reconnect, no conflicted copy", async ({ page }) => {
    const [a, b] = seededAccounts();
    const { id, shortcode, title } = await makeSharedNote(a, b);
    await signIn(page, a);
    await openAsOwner(page, id);
    const phone = await openPhone(b, id, shortcode, SHARED_BODY);
    try {
      await expect(editorIn(phone.page)).toContainText(SHARED_BODY, { timeout: 15_000 });
      await page.waitForTimeout(1500);

      await phone.setOffline(true);
      const offlineText = `offline-phone-${Date.now()}`;
      await typeAtEnd(phone.page, ` ${offlineText}`);
      const webText = `web-meanwhile-${Date.now()}`;
      await typeAtEnd(page, ` ${webText}`);
      await page.waitForTimeout(2500);
      await expect(editorIn(page)).not.toContainText(offlineText);

      await phone.setOffline(false);
      await expect(editorIn(page), "the phone's offline text reaches the web").toContainText(offlineText, { timeout: 20_000 });
      await expect(editorIn(phone.page), "the web's text reaches the phone").toContainText(webText, { timeout: 20_000 });
      await expect.poll(async () => (await serverNote(id)).doc ?? "", { timeout: 20_000 }).toContain(offlineText);
      await expect.poll(async () => (await serverNote(id)).content, { timeout: 20_000 }).toContain(offlineText);
      const s = await serverNote(id);
      expect(s.content).toContain(webText);
      expect(s.content.split(SHARED_BODY).length - 1).toBe(1);
      const { data: copies } = await adminClient().from("notes").select("id").eq("author", a.id).ilike("title", `${title}%conflicted%`);
      expect(copies ?? [], "no conflicted copy").toEqual([]);
    } finally {
      await phone.close();
    }
  });
});

test.describe("sharing API (the app's share sheet and Shared list)", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");

  test("share by email with a role, listed for the recipient with its owner, then removed", async () => {
    const [a, b] = seededAccounts();
    const { id, title } = await makeSharedNote(a, b, { share: false });
    const ta = (await mintSession(a)).accessToken;
    const tb = (await mintSession(b)).accessToken;

    expect((await api(ta, "POST", `/notes/${id}/share`, { email: b.email.toUpperCase(), role: "edit" })).status).toBe(200);
    const info = await api(ta, "GET", `/notes/${id}/share`);
    expect(info.json.users).toEqual([{ username: b.handle, role: "edit" }]);
    expect(info.json.canCollaborate).toBe(true);

    const list = await api(tb, "GET", "/shared");
    const item = (list.json.notes as any[]).find((n) => n.title === title);
    expect(item).toMatchObject({ source: "granted", owner: a.handle });
    const opened = await api(tb, "GET", `/shared/${item.shortcode}`);
    expect(opened.json.note).toMatchObject({ id, canEdit: true, authorUsername: a.handle });

    // Edit → view: the recipient goes read-only; their save is refused.
    expect((await api(ta, "POST", `/notes/${id}/share`, { username: b.handle, role: "view" })).status).toBe(200);
    expect((await api(tb, "GET", `/shared/${item.shortcode}`)).json.note.canEdit).toBe(false);
    expect((await api(tb, "PATCH", `/shared/${item.shortcode}`, { title, content: "nope" })).status).toBe(403);

    // A Draft owner can't add an editor (the web's rule): B is on Draft.
    const { id: bNote } = await makeSharedNote(b, a, { share: false });
    const r = await api(tb, "POST", `/notes/${bNote}/share`, { email: a.email, role: "edit" });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe("UPGRADE_REQUIRED");
    expect((await api(tb, "POST", `/notes/${bNote}/share`, { email: "nobody-here@example.invalid", role: "view" })).status).toBe(404);

    // Removed: gone from their list, the note refuses them, and so does its doc.
    expect((await api(ta, "DELETE", `/notes/${id}/share/people?username=${encodeURIComponent(b.handle)}`)).status).toBe(200);
    expect(((await api(tb, "GET", "/shared")).json.notes as any[]).some((n) => n.title === title)).toBe(false);
    expect((await api(tb, "GET", `/shared/${item.shortcode}`)).status).toBe(403);
    expect((await api(tb, "GET", `/collab?shortcode=${item.shortcode}`)).status).toBe(403);
  });
});
