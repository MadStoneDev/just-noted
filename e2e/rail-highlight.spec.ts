import type { Page } from "@playwright/test";
import { v4 as uuidv4 } from "uuid";
import { test, expect } from "./fixtures/no-conflicts";
import { seedState, seededAccounts, signIn } from "./fixtures/auth";
import { adminClient } from "./fixtures/admin";

// Redesign Stage 2, the rail's rule (docs/redesign/PLAN.md):
//   - Notes, Notebooks and Shared swap the sidebar panel only; the note in the
//     editor stays put.
//   - Exactly one rail item is lit, and it matches what's on screen: the main
//     area's full view (Settings, Help, Trash, Notifications, the grid) when one
//     is open, else the sidebar's panel.
//   - Help and Settings are pages with a way back to the notes.

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3050";
const rail = (page: Page) => page.getByRole("navigation", { name: "Main" });
const lit = (page: Page) => rail(page).locator('button[aria-current="page"]');
const railItem = (page: Page, name: string) => rail(page).getByRole("button", { name, exact: true });
const editor = (page: Page) => page.locator('main[aria-label="Note editor"] .ProseMirror').first();

async function expectLit(page: Page, name: string) {
  await expect(lit(page)).toHaveCount(1);
  await expect(lit(page)).toHaveAttribute("aria-label", name);
}

async function dismissConsent(page: Page) {
  await page.getByRole("button", { name: "Decline" }).first().click({ timeout: 2_000 }).catch(() => {});
}

test.describe("the rail", () => {
  test.skip(() => seededAccounts().length < 1, "needs a seeded account");
  test.use({ viewport: { width: 1440, height: 900 } });

  let noteId = "";
  let notebookName = "";
  const marker = `rail-e2e-${Date.now()}`;
  test.beforeAll(async () => {
    const [a] = seededAccounts();
    const db = adminClient();
    const nb = uuidv4();
    notebookName = `Rail nb ${Date.now() % 100000}`;
    const { error: nbErr } = await db.from("notebooks").insert({ id: nb, owner: a.id, name: notebookName });
    if (nbErr) throw nbErr;
    noteId = uuidv4();
    const { error } = await db.from("notes").insert({ id: noteId, author: a.id, title: marker, content: `${marker} body`, content_format: "markdown" });
    if (error) throw error;
  });

  async function openNote(page: Page) {
    const [a] = seededAccounts();
    await signIn(page, a);
    await page.goto(`${BASE_URL}/`);
    await dismissConsent(page);
    await page.locator(`[data-note-card="${noteId}"]`).click();
    await expect(editor(page)).toContainText(`${marker} body`);
  }

  test("Notes, Notebooks and Shared swap the sidebar and leave the note open", async ({ page }) => {
    await openNote(page);
    await expectLit(page, "Notes");

    await railItem(page, "Notebooks").click();
    await expectLit(page, "Notebooks");
    await expect(page.getByRole("heading", { name: "Notebooks", level: 2 })).toBeVisible();
    await expect(editor(page)).toContainText(`${marker} body`);

    await railItem(page, "Shared").click();
    await expectLit(page, "Shared");
    await expect(page.getByRole("heading", { name: "Shared", level: 2 })).toBeVisible();
    await expect(editor(page)).toContainText(`${marker} body`);

    await railItem(page, "Notes").click();
    await expectLit(page, "Notes");
    await expect(page.getByRole("heading", { name: "All Notes", level: 2 })).toBeVisible();
    await expect(editor(page)).toContainText(`${marker} body`);
    await expect(page).toHaveURL(`${BASE_URL}/`);
  });

  test("a notebook in the tree filters the notes list; All notebooks opens the grid", async ({ page }) => {
    await openNote(page);
    await railItem(page, "Notebooks").click();
    await page.getByTestId("notebook-row").filter({ hasText: notebookName }).getByText(notebookName, { exact: true }).click();
    await expectLit(page, "Notes");
    await expect(page.getByRole("navigation", { name: "Breadcrumb" }).or(page.getByRole("heading", { level: 2 })).first()).toContainText(notebookName);
    await expect(editor(page)).toContainText(`${marker} body`);
    await expect(page).toHaveURL(`${BASE_URL}/`);

    await railItem(page, "Notebooks").click();
    await page.getByRole("button", { name: "All notebooks" }).click();
    await expect(page).toHaveURL(`${BASE_URL}/notebooks`);
    await expectLit(page, "Notebooks");
  });

  test("full views light their own item, and Help and Settings lead back", async ({ page }) => {
    await openNote(page);

    // Trash opens from the Notes list: Notes stays lit.
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Trash", level: 1 })).toBeVisible();
    await expectLit(page, "Notes");

    await railItem(page, "Notifications").click();
    await expectLit(page, "Notifications");

    // Help is a page now: Tools and Roadmap live there.
    await railItem(page, "Help").click();
    await expect(page).toHaveURL(`${BASE_URL}/help`);
    await expectLit(page, "Help");
    await expect(page.getByRole("heading", { name: "Help", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Tools/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Roadmap/ })).toBeVisible();
    await expect(rail(page).getByRole("button", { name: "Tools" })).toHaveCount(0);
    await expect(rail(page).getByRole("button", { name: "Roadmap" })).toHaveCount(0);
    await page.getByRole("button", { name: "Back to notes" }).click();
    await expect(page).toHaveURL(`${BASE_URL}/`);
    await expect(editor(page)).toContainText(`${marker} body`);
    await expectLit(page, "Notes");

    // Settings: lit, and its Back arrow returns to the note.
    await railItem(page, "Settings").click();
    await expect(page).toHaveURL(`${BASE_URL}/settings`);
    await expectLit(page, "Settings");
    await page.getByRole("button", { name: "Back to notes" }).click();
    await expect(page).toHaveURL(`${BASE_URL}/`);
    await expect(editor(page)).toContainText(`${marker} body`);

    // Search (Ctrl+K) is a floating box: picking a note keeps Notes lit.
    await page.locator("body").press("Control+k");
    const search = page.getByRole("dialog", { name: "Search notes" });
    await expect(search).toBeVisible();
    await search.locator("input").fill(marker);
    await search.getByText(marker).first().click();
    await expect(search).toHaveCount(0);
    await expectLit(page, "Notes");
    await expect(editor(page)).toContainText(`${marker} body`);
  });

  test("a shared note's link opens it under Shared", async ({ page }) => {
    test.skip(!seedState()?.sharedNote || seededAccounts().length < 2, "needs the seeded A→B share");
    const [, b] = seededAccounts();
    await signIn(page, b);
    await page.goto(`${BASE_URL}/n/${seedState()!.sharedNote!.shortcode}`);
    await expect(page.locator('main[aria-label="Shared note"]')).toContainText("Shared with B for collaboration specs.");
    await expectLit(page, "Shared");
    await expect(page.getByRole("heading", { name: "Shared", level: 2 })).toBeVisible();
  });
});
