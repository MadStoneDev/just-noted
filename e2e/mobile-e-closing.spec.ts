import type { Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { test, expect } from "./fixtures/no-conflicts";
import { mintSession, seededAccounts, signIn } from "./fixtures/auth";
import { makeSharedNote, SHARED_BODY } from "./fixtures/collab";
import { adminClient } from "./fixtures/admin";
import { api, BASE_URL, EDITOR_HTML, editorIn, openPhone } from "./fixtures/phone";

// Milestone (e), closing round, against the real server (the app's API):
//
//   (1) link settings from the app's Share sheet: access level, password,
//       expiry, hide my name; a save that doesn't mention the password keeps
//       it (it used to be wiped by any link save)
//   (2) a recipient's pin, hide and manual order, in their list only
//   (3) collab chat: send with a quote, unread and read, edit, delete, the
//       owner's plan rule, and someone else's message can't be edited
//   (4) a quote taken in the phone's editor is found in the web's editor

async function shareRow(noteId: string) {
  const { data } = await adminClient().from("shared_notes").select("password_hash, expires_at, is_anonymous, link_permission, is_public").eq("note_id", noteId).single();
  return data as { password_hash: string | null; expires_at: string | null; is_anonymous: boolean; link_permission: string; is_public: boolean };
}

test.describe("the app's Share sheet: link settings", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");

  test("access level, password, expiry and hide my name, saved as the web saves them", async () => {
    const [a, b] = seededAccounts();
    const { id } = await makeSharedNote(a, b);
    const ta = (await mintSession(a)).accessToken;

    const r1 = await api(ta, "PUT", `/notes/${id}/share/link`, { linkPermission: "view", isAnonymous: true, password: "pw-one", expiresAt: "2099-01-31" });
    expect(r1.status).toBe(200);
    expect(r1.json).toMatchObject({ linkPermission: "view", hasPassword: true, isAnonymous: true });
    expect(r1.json.expiresAt).toMatch(/^2099-01-31/);
    const hash = (await shareRow(id)).password_hash;
    expect(hash).toBeTruthy();

    // Changing the level without touching the password keeps it; a Can edit
    // link always shows the owner's name.
    const r2 = await api(ta, "PUT", `/notes/${id}/share/link`, { linkPermission: "edit", isAnonymous: true, expiresAt: "2099-01-31" });
    expect(r2.json).toMatchObject({ linkPermission: "edit", hasPassword: true, isAnonymous: false });
    expect((await shareRow(id)).password_hash, "the password survives a link save").toBe(hash);

    // The recipient still has their access (people aren't touched by a link save).
    expect(r2.json.users).toEqual([{ username: b.handle, role: "edit" }]);

    // Password off, no expiry, link off.
    const r3 = await api(ta, "PUT", `/notes/${id}/share/link`, { linkPermission: "off", isAnonymous: false, password: null, expiresAt: null });
    expect(r3.json).toMatchObject({ linkPermission: "off", hasPassword: false, expiresAt: null });
    expect(await shareRow(id)).toMatchObject({ password_hash: null, expires_at: null, link_permission: "off", is_public: false });

    // Not the owner: refused.
    const tb = (await mintSession(b)).accessToken;
    expect((await api(tb, "PUT", `/notes/${id}/share/link`, { linkPermission: "view", isAnonymous: false, expiresAt: null })).status).toBe(403);
  });
});

test.describe("the app's Shared list: pin, hide, order", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");

  test("a recipient pins, hides and orders notes shared with them; only their view changes", async () => {
    const [a, b] = seededAccounts();
    const n1 = await makeSharedNote(a, b);
    const n2 = await makeSharedNote(a, b);
    const tb = (await mintSession(b)).accessToken;
    const mine = async () => ((await api(tb, "GET", "/shared")).json.notes as any[]).filter((n) => n.shortcode === n1.shortcode || n.shortcode === n2.shortcode);

    expect((await api(tb, "PATCH", `/shared/${n1.shortcode}/prefs`, { source: "granted", pinned: true })).status).toBe(200);
    expect((await api(tb, "PATCH", `/shared/${n2.shortcode}/prefs`, { source: "granted", hidden: true })).status).toBe(200);
    expect((await api(tb, "PUT", "/shared/order", { source: "granted", shortcodes: [n2.shortcode, n1.shortcode] })).status).toBe(200);
    const list = await mine();
    expect(list.find((n) => n.shortcode === n1.shortcode)).toMatchObject({ pinned: true, hidden: false, sortOrder: 1 });
    expect(list.find((n) => n.shortcode === n2.shortcode)).toMatchObject({ pinned: false, hidden: true, sortOrder: 0 });

    // Unhide and unpin.
    await api(tb, "PATCH", `/shared/${n2.shortcode}/prefs`, { source: "granted", hidden: false });
    await api(tb, "PATCH", `/shared/${n1.shortcode}/prefs`, { source: "granted", pinned: false });
    expect((await mine()).every((n) => !n.pinned && !n.hidden)).toBe(true);

    // Saved links can't be hidden (the web's rule); someone else's row is untouched.
    expect((await api(tb, "PATCH", `/shared/${n1.shortcode}/prefs`, { source: "saved", hidden: true })).status).toBe(400);
    const { data: readers } = await adminClient().from("shared_notes_readers").select("reader_id, pinned, hidden").eq("reader_id", a.id);
    expect((readers ?? []).every((r: any) => !r.pinned && !r.hidden)).toBe(true);
  });
});

test.describe("collab chat through the app's API", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");

  test("send with a quote, unread and read, edit, delete; only your own messages", async () => {
    const [a, b] = seededAccounts();
    const { id } = await makeSharedNote(a, b);
    const ta = (await mintSession(a)).accessToken;
    const tb = (await mintSession(b)).accessToken;

    const first = await api(ta, "GET", `/notes/${id}/chat`);
    expect(first.json).toMatchObject({ available: true, canSend: true, messages: [] });

    const anchor = { relStart: "AQID", relEnd: "AQIE", quote: "Shared with B" };
    expect((await api(tb, "POST", `/notes/${id}/chat`, { body: "from the phone", anchor })).status).toBe(200);
    expect((await api(ta, "GET", `/notes/${id}/chat?unread=1`)).json).toEqual({ success: true, available: true, unread: 1 });

    const list = await api(ta, "GET", `/notes/${id}/chat`);
    const msg = (list.json.messages as any[])[0];
    expect(msg).toMatchObject({ body: "from the phone", authorName: b.handle, isOwn: false, anchor });
    expect((await api(ta, "POST", `/notes/${id}/chat/read`)).status).toBe(200);
    expect((await api(ta, "GET", `/notes/${id}/chat?unread=1`)).json.unread).toBe(0);

    // Only the author edits or deletes.
    expect((await api(ta, "PATCH", `/chat/${msg.id}`, { body: "hijack" })).status).toBe(403);
    expect((await api(tb, "PATCH", `/chat/${msg.id}`, { body: "edited on the phone" })).status).toBe(200);
    expect(((await api(ta, "GET", `/notes/${id}/chat`)).json.messages as any[])[0]).toMatchObject({ body: "edited on the phone", isEdited: true });
    expect((await api(ta, "DELETE", `/chat/${msg.id}`)).status).toBe(403);
    expect((await api(tb, "DELETE", `/chat/${msg.id}`)).status).toBe(200);
    expect(((await api(ta, "GET", `/notes/${id}/chat`)).json.messages as any[])[0]).toMatchObject({ isDeleted: true, body: null });

    // Too long; empty.
    expect((await api(tb, "POST", `/notes/${id}/chat`, { body: "x".repeat(4001) })).status).toBe(400);
    expect((await api(tb, "POST", `/notes/${id}/chat`, { body: "   " })).status).toBe(400);
  });

  test("no chat for an unshared note or an outsider; read-only once the owner's plan lapses", async () => {
    const [a, b] = seededAccounts();
    const unshared = await makeSharedNote(a, b, { share: false });
    const ta = (await mintSession(a)).accessToken;
    const tb = (await mintSession(b)).accessToken;
    expect((await api(ta, "GET", `/notes/${unshared.id}/chat`)).json).toMatchObject({ available: false, messages: [] });
    expect((await api(tb, "GET", `/notes/${unshared.id}/chat`)).json).toMatchObject({ available: false });
    expect((await api(tb, "POST", `/notes/${unshared.id}/chat`, { body: "let me in" })).status).toBe(403);

    // B's own note, shared with A: B is on Draft, so the chat is read-only.
    const { id: bNote } = await makeSharedNote(b, a);
    const r = await api(tb, "GET", `/notes/${bNote}/chat`);
    expect(r.json).toMatchObject({ available: true, canSend: false });
    const sent = await api(ta, "POST", `/notes/${bNote}/chat`, { body: "hello" });
    expect(sent.status).toBe(403);
    expect(sent.json.error).toBe("Chat is read-only");
  });
});

test.describe("chat quotes between the phone and the web", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");
  test.skip(() => !existsSync(EDITOR_HTML), "build the app's editor first (npm run build:editor)");
  test.setTimeout(120_000);

  async function selectedText(page: Page) {
    return page.evaluate(() => window.getSelection()?.toString() ?? "");
  }

  test("a quote taken in the phone's editor jumps to the same text in the web's editor", async ({ page }) => {
    const [a, b] = seededAccounts();
    const { id, shortcode } = await makeSharedNote(a, b);
    const tb = (await mintSession(b)).accessToken;
    const phone = await openPhone(b, id, shortcode, SHARED_BODY);
    try {
      await expect(editorIn(phone.page)).toContainText(SHARED_BODY, { timeout: 15_000 });
      // Nothing selected: no quote.
      await expect.poll(async () => (await phone.ask({ type: "captureAnchor", noteId: id })).anchor, { timeout: 15_000 }).toBeNull();

      // Select "for collaboration" on the phone, once it's live.
      const target = "for collaboration";
      await phone.page.evaluate((t) => {
        const el = document.querySelector(".ProseMirror")!;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = (n.textContent ?? "").indexOf(t);
          if (i >= 0) {
            const r = document.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + t.length);
            const sel = window.getSelection()!;
            sel.removeAllRanges();
            sel.addRange(r);
            return;
          }
        }
      }, target);
      let anchor: any = null;
      await expect
        .poll(async () => {
          anchor = (await phone.ask({ type: "captureAnchor", noteId: id })).anchor;
          return anchor?.quote ?? null;
        }, { timeout: 15_000 })
        .toBe(target);
      expect((await phone.ask({ type: "showAnchor", noteId: id, anchor })).ok, "the phone finds its own quote").toBe(true);

      expect((await api(tb, "POST", `/notes/${id}/chat`, { body: "about this bit", anchor })).status).toBe(200);

      // The owner, on the web: open the note and the chat, tap the quote.
      // Its doc load is held back: the quote is tapped before the editor is
      // live (as on a busy machine, which is what made this test flaky) and
      // must wait for it rather than say the quote has gone.
      await page.route(/\/api\/collab\?/, async (route) => {
        await new Promise((r) => setTimeout(r, 4000));
        await route.continue();
      });
      await signIn(page, a);
      await page.goto(`${BASE_URL}/`);
      await page.locator(`[data-note-card="${id}"]`).click();
      await expect(editorIn(page)).toContainText(SHARED_BODY);
      await page.getByRole("button", { name: "Open chat" }).click();
      await page.getByTitle("Jump to the quoted text").click();
      await expect.poll(() => selectedText(page), { timeout: 10_000 }).toBe(target);
    } finally {
      await phone.close();
    }
  });
});

// ── 0.4.1: joining through a "Can edit" link; notebooks through the app's API ──

async function editLinkNote(owner: { id: string }, link: "edit" | "view") {
  const db = adminClient();
  const { data: note } = await db.from("notes").insert({ author: owner.id, title: `link-join ${Date.now()}`, content: SHARED_BODY }).select("id").single();
  const shortcode = `lj${Math.random().toString(36).slice(2, 10)}`;
  const { data: share } = await db
    .from("shared_notes")
    .insert({ note_id: (note as any).id, note_owner_id: owner.id, shortcode, is_public: true, is_anonymous: false, storage: "supabase", link_permission: link })
    .select("id")
    .single();
  return { noteId: (note as any).id as string, shareId: (share as any).id as string, shortcode };
}
const readerRows = async (shareId: string, userId: string) =>
  ((await adminClient().from("shared_notes_readers").select("role, reader_username").eq("shared_note", shareId).eq("reader_id", userId)).data ?? []) as { role: string; reader_username: string }[];

test.describe("a Can edit link adds a signed-in visitor to the share list", () => {
  test.skip(() => seededAccounts().length < 2, "needs 2 seeded accounts");

  test("the app: opening it adds them as an editor, once; a view link doesn't", async () => {
    const [a, b] = seededAccounts();
    const tb = (await mintSession(b)).accessToken;
    const edit = await editLinkNote(a, "edit");
    const opened = await api(tb, "GET", `/shared/${edit.shortcode}`);
    expect(opened.json.note).toMatchObject({ canEdit: true, recipientOrg: { source: "granted" } });
    expect(await readerRows(edit.shareId, b.id)).toEqual([{ role: "edit", reader_username: b.handle }]);
    await api(tb, "GET", `/shared/${edit.shortcode}`);
    expect(await readerRows(edit.shareId, b.id), "opening again adds nothing").toHaveLength(1);
    // It's in their list as shared with them, and the owner sees them.
    expect(((await api(tb, "GET", "/shared")).json.notes as any[]).find((n) => n.shortcode === edit.shortcode)).toMatchObject({ source: "granted", linkPermission: "edit" });
    const ta = (await mintSession(a)).accessToken;
    expect((await api(ta, "GET", `/notes/${edit.noteId}/share`)).json.users).toEqual([{ username: b.handle, role: "edit" }]);

    const view = await editLinkNote(a, "view");
    expect((await api(tb, "GET", `/shared/${view.shortcode}`)).json.note.canEdit).toBe(false);
    expect(await readerRows(view.shareId, b.id)).toEqual([]);
  });

  test("the web: a signed-in visitor joins and edits live; signed out, nobody is added", async ({ page, browser }) => {
    const [a, b] = seededAccounts();
    const edit = await editLinkNote(a, "edit");
    // Signed out first: the link opens, nobody is added.
    const anon = await browser.newContext();
    const anonPage = await anon.newPage();
    await anonPage.goto(`${BASE_URL}/n/${edit.shortcode}`);
    await expect(anonPage.getByText(SHARED_BODY).first()).toBeVisible({ timeout: 20_000 });
    await anon.close();
    expect(((await adminClient().from("shared_notes_readers").select("id").eq("shared_note", edit.shareId)).data ?? []).length).toBe(0);

    await signIn(page, b);
    await page.goto(`${BASE_URL}/n/${edit.shortcode}`);
    await expect(editorIn(page)).toContainText(SHARED_BODY, { timeout: 20_000 });
    await expect.poll(() => readerRows(edit.shareId, b.id)).toEqual([{ role: "edit", reader_username: b.handle }]);
  });
});

test.describe("notebooks through the app's API (the outage symptom)", () => {
  test.skip(() => seededAccounts().length < 1, "needs a seeded account");

  test("create, rename and delete a notebook with the app's bearer token", async () => {
    const [a] = seededAccounts();
    const ta = (await mintSession(a)).accessToken;
    const created = await api(ta, "POST", "/notebooks", { name: `e2e nb ${Date.now()}`, colour: "violet" });
    expect(created.status, JSON.stringify(created.json)).toBe(200);
    const id = created.json.notebook.id;
    expect((await api(ta, "PATCH", `/notebooks/${id}`, { name: "renamed e2e" })).json.notebook.name).toBe("renamed e2e");
    expect((await api(ta, "DELETE", `/notebooks/${id}`)).status).toBe(200);
    expect((await api("not-a-token", "POST", "/notebooks", { name: "x" })).status).toBe(401);
  });
});
