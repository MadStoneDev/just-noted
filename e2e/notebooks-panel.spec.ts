import { v4 as uuidv4 } from "uuid";
import { test, expect } from "./fixtures/no-conflicts";
import { signIn, type SeededAccount } from "./fixtures/auth";
import { adminClient, hasAdminEnv, purgeTestUser, TEST_EMAIL_DOMAIN } from "./fixtures/admin";

// Mobile round 3, the web side (kept in step with the app):
//  3. note excerpts in the sidebar are plain text (no markdown, escapes or entities)
//  4. the Notebooks panel: All notes, Loose notes, a hairline, then the tree
//     with chevrons on notebooks that have sections, and the colour dot
//  5. rows: hairline between notebooks, the name in bold, "N notes" under it
//  6. bottom: + New Notebook and a toggle that shows/hides private notebooks,
//     remembered on this device
//
// Runs as its own throwaway account (created here, purged after), so its
// notebooks and notes never touch the shared seeded accounts' counts.

let acc: SeededAccount | null = null;
const ids = { work: uuidv4(), meetings: uuidv4(), diary: uuidv4(), note: uuidv4() };

test.describe("notebooks panel and excerpts (web)", () => {
  test.skip(!hasAdminEnv(), "needs the service-role key in .env.e2e");

  test.beforeAll(async () => {
    const db = adminClient();
    const tag = Math.random().toString(16).slice(2, 8);
    const email = `e2e-nb-${tag}@${TEST_EMAIL_DOMAIN}`;
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
    const handle = `e2enb${tag}`;
    await db.from("authors").upsert({ id: data.user.id, username: handle });
    acc = { label: "NB", id: data.user.id, email, handle };
    const nbs: Record<string, unknown>[] = [
      { id: ids.work, owner: acc.id, name: "Work e2e", colour: "pink", display_order: 1 },
      { id: ids.meetings, owner: acc.id, name: "Meetings e2e", parent_id: ids.work, display_order: 1 },
      { id: ids.diary, owner: acc.id, name: "Diary e2e", is_private: true, display_order: 2 },
    ];
    for (const nb of nbs) {
      const { error: e } = await db.from("notebooks").insert(nb);
      if (e) throw e;
    }
    const { error: nErr } = await db.from("notes").insert({
      id: ids.note,
      author: acc.id,
      title: "Excerpt e2e",
      content: "**Bold** start, \\_escaped\\_ and [a link](https://x.y)\\\n- [ ] a task\n\n&nbsp;\n\n`code` &amp; more",
      content_format: "markdown",
      notebook_id: ids.work,
    });
    if (nErr) throw nErr;
  });

  test.afterAll(async () => {
    if (acc) await purgeTestUser(acc.id);
  });

  test("excerpts are plain text", async ({ page }) => {
    await signIn(page, acc!);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "All Notes" }).first()).toBeVisible();
    const card = page.locator(`[data-note-card="${ids.note}"]`);
    await expect(card).toBeVisible();
    await expect(card).toContainText("Bold start, _escaped_ and a link · a task · code & more");
    const text = await card.innerText();
    expect(text).not.toMatch(/\*\*|\\|&nbsp;|&amp;|\[ \]|`/);
  });

  test("tree structure, row style and the private toggle (remembered)", async ({ page }) => {
    await signIn(page, acc!);
    await page.goto("/notebooks");
    const rows = page.getByTestId("notebook-row");
    await expect(rows.first()).toBeVisible();

    // All notes, Loose notes above the tree.
    await expect(page.getByRole("button", { name: /^All notes/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Loose notes/ })).toBeVisible();

    // Top level: Work (with a chevron; its count includes its section) and the private Diary.
    await expect(rows).toHaveCount(2);
    const work = rows.filter({ hasText: "Work e2e" });
    await expect(work).toContainText("1 note");
    const name = work.getByText("Work e2e", { exact: true });
    // Polled: the list re-renders once the server's copy lands, and a style
    // read from a row that was just replaced comes back empty.
    await expect.poll(() => name.evaluate((el) => Number(getComputedStyle(el).fontWeight))).toBeGreaterThanOrEqual(600);
    await expect.poll(() => work.evaluate((el) => getComputedStyle(el).borderBottomStyle)).toBe("solid");
    await expect(rows.filter({ hasText: "Diary e2e" }).getByLabel("Private")).toBeVisible();

    // The chevron expands Work's section.
    await work.getByRole("button", { name: "Expand" }).click();
    await expect(rows.filter({ hasText: "Meetings e2e" })).toContainText("0 notes");

    // Hide private notebooks: Diary goes, and stays gone after a reload.
    await expect(page.getByRole("button", { name: "New Notebook", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Hide private notebooks" }).click();
    await expect(rows.filter({ hasText: "Diary e2e" })).toHaveCount(0);
    await page.reload();
    await expect(rows.filter({ hasText: "Work e2e" })).toBeVisible();
    await expect(rows.filter({ hasText: "Diary e2e" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show private notebooks" })).toHaveAttribute("aria-pressed", "false");

    await page.getByRole("button", { name: "Show private notebooks" }).click();
    await expect(rows.filter({ hasText: "Diary e2e" })).toBeVisible();
  });
});
