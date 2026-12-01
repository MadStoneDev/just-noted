import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures/no-conflicts";
import { seededAccounts, signIn } from "./fixtures/auth";
import { makeSharedNote, serverNote } from "./fixtures/collab";

// Rapid check / uncheck of a task with slow saves: the LAST toggle wins, in
// the editor and on the server. No save response, realtime echo or refresh may
// put back an older state.
//
// The regression: tick (save S1 goes out), untick while S1 is in flight (the
// text is back on the saved baseline, so nothing new is queued). When S1 landed
// the store took its version before the editor had recorded S1 as saved; the
// editor saw "no unsaved edits, newer version" and adopted S1's text — the
// checkbox snapped back to ticked, and that is what got saved.
//
// Every content save is held SAVE_LATENCY_MS AFTER it reached the server (the
// write lands, its realtime echo goes out, the answer waits), so echoes arrive
// before the responses, as on a slow connection.

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3050";
const EDITOR = ".ProseMirror";
const SAVE_LATENCY_MS = 1500;

const isContentSave = (body: string) => body.includes('"baseVersion"') || body.includes('"operation":"update"');

async function slowSaves(page: Page) {
  const seen = { started: 0, answered: 0 };
  await page.route("**/*", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"] || !isContentSave(req.postData() ?? "")) {
      return route.continue();
    }
    seen.started++;
    const res = await route.fetch(); // the write lands now…
    await new Promise((r) => setTimeout(r, SAVE_LATENCY_MS)); // …its answer is late
    await route.fulfill({ response: res }).catch(() => {});
    seen.answered++;
  });
  return seen;
}

async function clickCheckbox(page: Page, nth = 0) {
  const p = await page.evaluate((i) => {
    const li = document.querySelectorAll(".ProseMirror li[data-item-type='task']")[i] as HTMLElement;
    const r = li.getBoundingClientRect();
    return { x: r.left + 8, y: r.top + 12 };
  }, nth);
  await page.mouse.click(p.x, p.y);
}

const checkedInEditor = (page: Page, nth = 0) =>
  page.evaluate((i) => document.querySelectorAll(".ProseMirror li[data-item-type='task']")[i]?.getAttribute("data-checked"), nth);

async function openNote(page: Page, body: string) {
  const [a, b] = seededAccounts();
  const { id } = await makeSharedNote(a, b, { share: false, body });
  await signIn(page, a);
  await page.goto(`${BASE_URL}/`);
  await expect(page.getByRole("heading", { name: "All Notes" })).toBeVisible();
  await page.locator(`[data-note-card="${id}"]`).click();
  await expect(page.locator(EDITOR).first()).toContainText("buy milk");
  await expect(page.getByTestId("save-status")).toHaveText("Synced");
  return id;
}

/** Settled: the status is "Synced", no save is out, and it stays that way. */
async function settle(page: Page, seen: { started: number; answered: number }) {
  await expect.poll(() => seen.started === seen.answered, { timeout: 30_000 }).toBe(true);
  await expect(page.getByTestId("save-status")).toHaveText("Synced", { timeout: 30_000 });
  await page.waitForTimeout(SAVE_LATENCY_MS + 1500);
  await expect.poll(() => seen.started === seen.answered, { timeout: 30_000 }).toBe(true);
  await expect(page.getByTestId("save-status")).toHaveText("Synced", { timeout: 30_000 });
}

test.describe("task checkbox: the last toggle wins", () => {
  test.setTimeout(120_000);
  test.skip(() => seededAccounts().length < 2, "needs the seeded accounts");

  test("untick while the tick's save is in flight", async ({ page }) => {
    const id = await openNote(page, "- [ ] buy milk\n- [ ] call home");
    const seen = await slowSaves(page);

    await clickCheckbox(page);
    expect(await checkedInEditor(page)).toBe("true");
    // The tick's save is out (held): untick now.
    await expect.poll(() => seen.started, { timeout: 15_000 }).toBe(1);
    await clickCheckbox(page);
    expect(await checkedInEditor(page)).toBe("false");

    await settle(page, seen);
    expect(await checkedInEditor(page)).toBe("false");
    await expect.poll(async () => (await serverNote(id)).content).toMatch(/^- \[ \] buy milk/);
  });

  test("a burst of rapid toggles across slow saves ends on the last one", async ({ page }) => {
    const id = await openNote(page, "- [ ] buy milk\n- [ ] call home");
    const seen = await slowSaves(page);

    // 9 toggles (ticked at the end), spaced so saves start and land in between.
    const gaps = [120, 80, 2300, 150, 900, 2200, 60, 1700];
    for (let i = 0; i < 9; i++) {
      await clickCheckbox(page);
      expect(await checkedInEditor(page)).toBe(i % 2 === 0 ? "true" : "false");
      if (i < gaps.length) await page.waitForTimeout(gaps[i]);
    }
    expect(await checkedInEditor(page)).toBe("true");

    await settle(page, seen);
    expect(await checkedInEditor(page)).toBe("true");
    expect(await checkedInEditor(page, 1)).toBe("false");
    await expect.poll(async () => (await serverNote(id)).content).toMatch(/^- \[x\] buy milk\n- \[ \] call home/);

    // And it's what a fresh load shows.
    await page.unroute("**/*");
    await page.reload();
    await expect(page.locator(EDITOR).first()).toContainText("buy milk");
    await expect.poll(() => checkedInEditor(page)).toBe("true");
  });
});
