// A remote caret (y-prosemirror's widget) must not move the text: the lines
// around it keep their places, and the caret sits on its own line's text, not
// above it. Two editors in one room over the LOCAL Supabase Realtime (.env.e2e).
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "../dist/editor.html"), "utf8");
function e2eEnv(): Record<string, string> {
  const p = join(here, "../../../.env.e2e");
  if (!existsSync(p)) return {};
  return Object.fromEntries(readFileSync(p, "utf8").split("\n").map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim())).filter((m): m is RegExpExecArray => !!m).map((m) => [m[1], m[2].replace(/^"|"$/g, "")]));
}
const env = e2eEnv();
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

async function openEditor(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as any;
    w.__msgs = [];
    w.ReactNativeWebView = { postMessage: (s: string) => {
      const m = JSON.parse(s); w.__msgs.push(m);
      if (m.type === "collabLoad") setTimeout(() => w.__jn.receive({ type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: true, state: null, localStates: [] }), 10);
      if (m.type === "collabSave") setTimeout(() => w.__jn.receive({ type: "collabSaved", noteId: m.noteId, requestId: m.requestId, state: null }), 10);
    } };
  });
  await page.route("http://localhost:4799/", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await page.goto("http://localhost:4799/");
  await expect.poll(() => page.evaluate(() => (window as any).__msgs.some((m: any) => m.type === "ready"))).toBe(true);
  return page;
}
async function loadCollab(page: Page, noteId: string, markdown: string, name: string) {
  await page.evaluate(({ noteId, markdown, name, url, anon }) => (window as any).__jn.receive({
    type: "load", noteId, markdown, contentFormat: "markdown", readOnly: false, placeholder: "", focus: false,
    collab: { roomKey: noteId, user: { name, color: "#E0723C" }, realtime: { url, apiKey: anon, accessToken: null }, editableWhileUnavailable: false },
  }), { noteId, markdown, name, url: URL_, anon: ANON });
  await expect.poll(async () => (await page.evaluate(() => (window as any).__msgs as any[])).some((m) => m.type === "collabState" && m.noteId === noteId && m.state === "ready"), { timeout: 15_000 }).toBe(true);
}
// Chromium flags: WebKit refuses to launch with them, and has no such checks.
test.use({
  launchOptions: [
    async ({ browserName }, use) =>
      use(browserName === "chromium" ? { args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"] } : {}),
    { scope: "worker" },
  ],
});

const tops = (page: Page) =>
  page.evaluate(() => Array.from(document.querySelectorAll(".ProseMirror li, .ProseMirror p")).map((e) => Math.round(e.getBoundingClientRect().top)));
/** The caret's box and the text box of the line it's on. */
const caretAndText = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector(".ProseMirror-yjs-cursor")!;
    const r = document.createRange();
    r.selectNodeContents(c.parentElement!.firstChild!);
    const t = r.getBoundingClientRect();
    const b = c.getBoundingClientRect();
    return { caret: [Math.round(b.top), Math.round(b.bottom)], text: [Math.round(t.top), Math.round(t.bottom)] };
  });
// Where `s` ends: the left edge of its LAST character. Not the first: the
// caret splits the text node right before `s`, and WebKit reports a range
// that starts a text node with different rounding (96 vs 97 here) though the
// glyphs don't move a pixel (checked by screenshot). A range inside the run
// is measured the same way before and after.
const rightOf = (page: Page, s: string) =>
  page.evaluate((s) => {
    const walker = document.createTreeWalker(document.querySelector(".ProseMirror")!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent!.indexOf(s);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i + s.length - 1);
      r.setEnd(n, i + s.length);
      return Math.round(r.getBoundingClientRect().left);
    }
    return null;
  }, s);

test.describe("a remote caret leaves the layout alone", () => {
  test.beforeAll(async () => {
    test.skip(!URL_ || !ANON, "local Supabase (.env.e2e) not configured");
  });

  test("at a line's end and mid-line: no line moves, the caret sits on the text", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    try {
      const a = await openEditor(ctxA);
      const b = await openEditor(ctxB);
      const noteId = randomUUID();
      const md = "Plan for the beds\n\n- Bed 1: tomatoes\n- Bed 2: beans\n- Bed 3: herbs\n\nAfter the list";
      await loadCollab(a, noteId, md, "ann");
      await loadCollab(b, noteId, md, "bob");
      await b.waitForTimeout(800);
      const before = await tops(b);
      const beansBefore = await rightOf(b, "beans");

      // At the end of "Bed 1" (where ProseMirror adds its separator image).
      await a.getByText("Bed 1: tomatoes").click();
      await a.keyboard.press("End");
      await expect(b.locator(".ProseMirror-yjs-cursor").filter({ hasText: "ann" })).toHaveCount(1, { timeout: 5_000 });
      await b.waitForTimeout(300);
      expect(await tops(b), "no line moves").toEqual(before);
      const end = await caretAndText(b);
      expect(Math.abs(end.caret[0] - end.text[0]), `caret top on the text (${JSON.stringify(end)})`).toBeLessThanOrEqual(1);
      expect(Math.abs(end.caret[1] - end.text[1]), `caret bottom on the text (${JSON.stringify(end)})`).toBeLessThanOrEqual(1);

      // Mid-line: nothing after it moves sideways either.
      await a.getByText("Bed 2: beans").click();
      await a.keyboard.press("End");
      for (let i = 0; i < 5; i++) await a.keyboard.press("ArrowLeft");
      await expect.poll(() => b.evaluate(() => document.querySelector(".ProseMirror-yjs-cursor")?.closest("li")?.textContent ?? "")).toContain("beans");
      await b.waitForTimeout(300);
      expect(await tops(b), "no line moves").toEqual(before);
      expect(await rightOf(b, "beans"), "the text after the caret stays put").toBe(beansBefore);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
