import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures/no-conflicts";
import { seededAccounts, signIn } from "./fixtures/auth";
import { makeSharedNote, serverNote } from "./fixtures/collab";

// The save status follows the actual saves: "Saving…" while an edit is on its
// way, then "Saved" (guest) / "Synced" (cloud) within a second of the server
// confirming it, for a normal note and a shared one. And it never says
// "Not saved" for text the server has.
//
// The regression: a save whose write landed but whose answer was lost (a
// dropped response, a slow cold start), with the connection gone for a moment
// after, used to read "Not saved" until the 30 s retry timer, because the
// three quick retries all fired inside ~50 ms of the failure. The server
// reporting post-write doc upkeep errors as a failed save did the same.

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3050";
const EDITOR = ".ProseMirror";

// Every save-status label the page shows, with when it appeared (page clock).
async function recordStatus(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__statusLog = [] as { s: string; at: number }[];
    let last: string | null = null;
    const tick = () => {
      const s = document.querySelector('[data-testid="save-status"]')?.textContent ?? null;
      if (s !== null && s !== last) {
        last = s;
        w.__statusLog.push({ s, at: Date.now() });
      }
    };
    new MutationObserver(tick).observe(document, { subtree: true, childList: true, characterData: true });
    setInterval(tick, 25);
  });
}
const statusLog = (page: Page) => page.evaluate(() => (window as any).__statusLog as { s: string; at: number }[]);
const status = (page: Page) => page.getByTestId("save-status");

// The note-content save, as the client sends it (a Next server action).
const isContentSave = (body: string) =>
  body.includes('"baseVersion"') || body.includes('"operation":"update"');

// Times (page clock) at which a content save's response reached the page.
async function trackSaveResponses(page: Page) {
  const confirmed: number[] = [];
  page.on("response", async (r) => {
    const req = r.request();
    if (!req.headers()["next-action"] || !isContentSave(req.postData() ?? "")) return;
    if (r.status() !== 200) return;
    const body = await r.text().catch(() => "");
    if (body.includes('"success":true')) confirmed.push(await page.evaluate(() => Date.now()).catch(() => 0));
  });
  return confirmed;
}

async function typeAtEnd(page: Page, text: string) {
  await page.locator(EDITOR).first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

const SAVED = /^(Saved|Synced)$/;

// Normal saves: each edit goes "Saving…" → saved within a second of the
// server's confirmation, and "Not saved" never appears.
async function expectEachSaveConfirmed(page: Page, noteId: string | null, markers: string[]) {
  const confirmed = await trackSaveResponses(page);
  for (const m of markers) {
    const before = confirmed.length;
    await typeAtEnd(page, ` ${m}`);
    await expect(status(page)).toHaveText("Saving…");
    await expect.poll(() => confirmed.length, { timeout: 15_000 }).toBeGreaterThan(before);
    await expect(status(page)).toHaveText(SAVED, { timeout: 1_000 });
    const log = await statusLog(page);
    const savedAt = log.filter((e) => SAVED.test(e.s)).at(-1)!.at;
    expect(savedAt - confirmed.at(-1)!).toBeLessThan(1_000);
    if (noteId) expect((await serverNote(noteId)).content).toContain(m);
  }
  expect((await statusLog(page)).map((e) => e.s)).not.toContain("Not saved");
}

// A save whose write lands but whose answer is lost, then ~0.6 s without a
// connection: the label stays "Saving…" and reaches saved, never "Not saved".
async function expectLostAnswerStillSaved(page: Page, check: (marker: string) => Promise<boolean>) {
  let outageUntil = 0;
  let dropped = 0;
  await page.route("**/*", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"] || !isContentSave(req.postData() ?? "")) {
      return route.continue();
    }
    if (dropped === 0) {
      dropped++;
      await route.fetch(); // the write reaches the server…
      outageUntil = Date.now() + 600;
      return route.abort("connectionreset"); // …its answer never comes back
    }
    if (Date.now() < outageUntil) return route.abort("internetdisconnected");
    return route.continue();
  });

  const marker = `lost-${Date.now()}`;
  await typeAtEnd(page, ` ${marker}`);
  await expect.poll(() => dropped, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => check(marker), { timeout: 10_000 }).toBe(true); // the server has it
  await expect(status(page)).toHaveText(SAVED, { timeout: 8_000 });
  expect((await statusLog(page)).map((e) => e.s)).not.toContain("Not saved");
  await page.unroute("**/*");
}

test.describe("save status follows the saves", () => {
  test.setTimeout(120_000);

  test("guest note", async ({ page }) => {
    await recordStatus(page);
    await page.goto(`${BASE_URL}/`);
    await expect(page.getByRole("heading", { name: "All Notes" })).toBeVisible();
    await page.getByRole("main", { name: "Note editor" }).getByRole("button", { name: "New note" }).click();
    await expect(page.locator(EDITOR).first()).toBeVisible();
    await expectEachSaveConfirmed(page, null, ["g1", "g2"]);
    await expect(status(page)).toHaveText("Saved");
    // Guest notes live in Redis: the server copy is what a fresh fetch of the
    // notes returns, checked here through the app's own reload.
    const lastSaved = async (m: string) => (await page.locator(EDITOR).first().innerText()).includes(m);
    await expectLostAnswerStillSaved(page, lastSaved);
    await page.reload();
    await expect(page.locator(EDITOR).first()).toContainText("lost-", { timeout: 20_000 });
  });

  for (const kind of ["normal", "shared"] as const) {
    test(`signed-in ${kind} note`, async ({ page }) => {
      test.skip(seededAccounts().length < 2, "needs 2 seeded accounts");
      const [a, b] = seededAccounts();
      const body = kind === "normal" ? "A normal note." : "A shared note.";
      const { id } = await makeSharedNote(a, b, { share: kind === "shared", body });
      await recordStatus(page);
      await signIn(page, a);
      const collab = kind === "shared"
        ? page.waitForRequest((r) => r.url().includes("/api/collab") && r.url().includes(id), { timeout: 20_000 })
        : null;
      await page.goto(`${BASE_URL}/`);
      await expect(page.getByRole("heading", { name: "All Notes" })).toBeVisible();
      await page.locator(`[data-note-card="${id}"]`).click();
      await expect(page.locator(EDITOR).first()).toContainText(body);
      await expect(status(page)).toHaveText("Synced");
      if (collab) {
        await collab;
        // Bound to the doc: its saves are projections of the merged state.
        await expect.poll(async () => (await serverNote(id)).doc ?? "", { timeout: 20_000 }).toContain(body);
      }

      await expectEachSaveConfirmed(page, id, [`${kind}1`, `${kind}2`]);
      await expectLostAnswerStillSaved(page, async (m) => (await serverNote(id)).content.includes(m));
      const s = await serverNote(id);
      expect(s.content).toContain(body);
      if (kind === "shared") expect(s.doc).toContain(`${kind}2`);
    });
  }
});
