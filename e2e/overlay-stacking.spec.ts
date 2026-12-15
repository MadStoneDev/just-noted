import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/no-conflicts";

// Overlays opened from the side panel sit above the note editor at desktop
// widths, and take the clicks.
//
// Regression for: at lg+ (1024px and up) the side panel is its own stacking
// context (`isolation: isolate`), so the Filter & sort dialog it rendered,
// although `position: fixed`, was layered inside the panel and the note pane
// (later in the page) painted over it. Below lg the panel fills the screen, so
// it didn't show there. Overlays now render through a portal at the document
// root on one z-index scale (src/components/ds/layer.tsx).
//
// Runs as an anonymous (local, Redis-backed) user — see e2e/README.md.

test.use({ viewport: { width: 1440, height: 900 } });

const editor = (page: Page) => page.locator(".ProseMirror").first();

/** Whether the topmost element at each of these points of `target` is inside it. */
async function isTopmostAt(target: Locator, points: Array<[number, number]>): Promise<boolean[]> {
  return target.evaluate((el, pts) => {
    const r = el.getBoundingClientRect();
    return pts.map(([fx, fy]) => {
      const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      return !!hit && el.contains(hit);
    });
  }, points);
}

test("desktop: Filter & sort opens above the note editor and is clickable", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "All Notes" })).toBeVisible();
  // The consent banner (it has a Decline in each layout; one is hidden).
  await page.getByRole("button", { name: "Decline" }).filter({ visible: true }).first().click({ timeout: 3_000 }).catch(() => {});

  // A note open in the editor, beside the side panel.
  await page.getByRole("button", { name: "New note" }).filter({ visible: true }).first().click();
  await expect(editor(page)).toBeVisible();
  const editorBox = (await editor(page).boundingBox())!;
  expect(editorBox.width).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Filter", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Filter & sort" });
  await expect(dialog).toBeVisible();
  // Wait for the open transition, so the hit tests see the final layout.
  await expect.poll(() => dialog.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

  // It overlaps the editor: that's where the bug showed.
  const box = (await dialog.boundingBox())!;
  const overlaps =
    box.x < editorBox.x + editorBox.width && box.x + box.width > editorBox.x &&
    box.y < editorBox.y + editorBox.height && box.y + box.height > editorBox.y;
  expect(overlaps, "the dialog lies over the editor").toBe(true);

  // Rendered at the document root, outside the side panel that trapped it.
  expect(await dialog.evaluate((el) => el.closest("aside") === null)).toBe(true);

  // Topmost at its centre and corners: nothing (the editor) paints over it.
  const points: Array<[number, number]> = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]];
  expect(await isTopmostAt(dialog, points)).toEqual(points.map(() => true));

  // Its backdrop covers the whole note pane, the header bar and the editor
  // toolbar included (those used to paint over the backdrop).
  const coveredEdges = await dialog.evaluate((el) => {
    const layer = el.parentElement!; // the fixed overlay: backdrop + dialog
    const pane = document.getElementById("main-content")!.getBoundingClientRect();
    const x = pane.left + pane.width * 0.75;
    return [pane.top + 12, pane.bottom - 12].map((y) => {
      const hit = document.elementFromPoint(x, y);
      return !!hit && layer.contains(hit);
    });
  });
  expect(coveredEdges, "note header and toolbar are under the overlay").toEqual([true, true]);

  // And it takes clicks (Playwright refuses a click another element would get).
  const titleSort = dialog.getByRole("button", { name: "Title A–Z" });
  await titleSort.click();
  await expect(titleSort).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "Manual" }).click();
  await expect(titleSort).toHaveAttribute("aria-pressed", "false");

  await dialog.getByRole("button", { name: "Close filters" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editor(page)).toBeVisible();
});
