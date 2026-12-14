import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/no-conflicts";

// Enter in lists on the website, and what the note saves. Runs in the desktop
// chromium project and, with PW_WEBKIT=1, in "ipad-webkit": WebKit with
// Playwright's iPad profile (an iOS user agent and touch), where the editor
// takes ProseMirror's iOS Enter path exactly as iPad Safari does. WebKit needs
// system libraries; see e2e/README.md ("iPad WebKit") for running it in Docker.
//
// Regression for: on iPad Safari, Enter at the end of the last list item put an
// empty paragraph after the list instead of a new item, and the note saved as
// "- last items entered\n\n&nbsp;\n". Every note ending in a list also saved a
// stray "&nbsp;" line (the editor's trailing empty paragraph).
//
// Runs as an anonymous (local, Redis-backed) user — see e2e/README.md.

const editor = (page: Page) => page.locator(".ProseMirror").first();

async function waitForApp(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "All Notes" })).toBeVisible();
  // The consent banner (it has a Decline in each layout; one is hidden).
  await page.getByRole("button", { name: "Decline" }).filter({ visible: true }).first().click({ timeout: 3_000 }).catch(() => {});
}

/** Tap (touch devices) or click, as the device would. */
async function press(target: ReturnType<Page["locator"]>): Promise<void> {
  if (test.info().project.use.hasTouch) await target.tap();
  else await target.click();
}

/** At iPad width the list and the editor are separate screens: open the note from the list. */
async function openNoteIfListShown(page: Page): Promise<void> {
  await page.waitForTimeout(500);
  if (await editor(page).isVisible()) return;
  await press(page.getByText(/^New Note #\d+$/).filter({ visible: true }).first());
  await expect(editor(page)).toBeVisible();
}

async function createNote(page: Page): Promise<void> {
  // Desktop: the empty editor's button. iPad width: the notes list's.
  await press(page.getByRole("button", { name: "New note" }).filter({ visible: true }).first());
  await openNoteIfListShown(page);
}

/** Wait for the editor's debounced change + autosave to land. */
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(1500);
  await expect
    .poll(() => page.evaluate(() => /Saving/.test(document.getElementById("main-content")?.textContent ?? "")))
    .toBe(false);
  await page.waitForTimeout(500);
}

async function focusEditor(page: Page): Promise<void> {
  await press(editor(page).locator("p, li").last());
  await page.waitForTimeout(200);
}

/** Type lines, pressing Enter between them; "" is an Enter on an empty line. */
async function typeLines(page: Page, lines: string[]): Promise<void> {
  await focusEditor(page);
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      await page.keyboard.press("Enter");
      // Past ProseMirror's iOS Enter fallback (200 ms), as a person types.
      await page.waitForTimeout(250);
    }
    if (lines[i]) await page.keyboard.type(lines[i]);
  }
}

/** The note's markdown exactly as stored ("View markdown source"), trailing lines included. */
async function storedMarkdown(page: Page): Promise<string> {
  await page.getByTitle("View markdown source").click();
  const md = await page.getByPlaceholder("# Markdown source").inputValue();
  await page.getByTitle("View formatted").click();
  await expect(editor(page)).toBeVisible();
  return md;
}

const CASES: Array<{ name: string; lines: string[]; markdown: string; items: number; probe: string }> = [
  {
    name: "bullets: Enter at the end of the last item adds an item",
    lines: ["- one", "last items entered", "three"],
    markdown: "- one\n- last items entered\n- three\n",
    items: 3,
    probe: "three",
  },
  {
    name: "numbered: Enter continues the numbering",
    lines: ["1. one", "two", "three"],
    markdown: "1. one\n2. two\n3. three\n",
    items: 3,
    probe: "three",
  },
  {
    name: "tasks: Enter adds an unticked task",
    lines: ["- [ ] one", "two"],
    markdown: "- [ ] one\n- [ ] two\n",
    items: 2,
    probe: "two",
  },
  {
    name: "Enter on an empty item ends the list; nothing stray is saved",
    lines: ["- one", "two", "", ""],
    markdown: "- one\n- two\n",
    items: 2,
    probe: "two",
  },
  {
    name: "Enter on an empty item ends the list; typing goes after it",
    lines: ["- one", "two", "", "after"],
    markdown: "- one\n- two\n\nafter\n",
    items: 2,
    probe: "after",
  },
];

test.describe("Enter in lists, and no stray empty line saved", () => {
  for (const c of CASES) {
    test(c.name, async ({ page }) => {
      await page.goto("/");
      await waitForApp(page);
      await createNote(page);

      await typeLines(page, c.lines);
      await settle(page);

      await expect(editor(page).locator("li")).toHaveCount(c.items);
      const md = await storedMarkdown(page);
      expect(md).toBe(c.markdown);
      expect(md).not.toContain("&nbsp;");

      await page.reload();
      await waitForApp(page);
      await openNoteIfListShown(page);
      await expect(editor(page)).toContainText(c.probe, { timeout: 20_000 });
      await expect(editor(page).locator("li")).toHaveCount(c.items);
      expect(await storedMarkdown(page)).toBe(c.markdown);
    });
  }

  test("an intentional empty line mid-note is still kept", async ({ page }) => {
    await page.goto("/");
    await waitForApp(page);
    await createNote(page);
    await typeLines(page, ["- one", "", "", "b"]);
    await settle(page);
    expect(await storedMarkdown(page)).toBe("- one\n\n&nbsp;\n\nb\n");
  });
});
