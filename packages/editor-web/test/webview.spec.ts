// The built WebView editor (dist/editor.html) in a real browser: the bridge
// protocol, "opening a note is never an edit", flush, and format commands.
// Run: npm run test:editor-webview (builds first).
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../dist/editor.html"), "utf8");

async function open(page: Page) {
  await page.addInitScript(() => {
    (window as any).__msgs = [];
    (window as any).ReactNativeWebView = {
      postMessage: (s: string) => (window as any).__msgs.push(JSON.parse(s)),
    };
  });
  await page.route("http://editor.test/", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await page.goto("http://editor.test/");
  await expect.poll(() => page.evaluate(() => (window as any).__msgs.some((m: any) => m.type === "ready"))).toBe(true);
}
const send = (page: Page, msg: unknown) => page.evaluate((m) => (window as any).__jn.receive(m), msg);
const msgs = (page: Page) => page.evaluate(() => (window as any).__msgs as any[]);
const loadNote = async (page: Page, markdown: string, noteId = "n1") => {
  await send(page, { type: "load", noteId, markdown, contentFormat: "markdown", readOnly: false, placeholder: "Start writing…", focus: false });
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "loaded" && m.noteId === noteId)).toBe(true);
};

const SAMPLE = [
  "# Heading",
  "",
  "Some **bold** and *italic* and `code`.",
  "",
  "- one",
  "- two",
  "  - nested",
  "",
  "1. first",
  "2. second",
  "",
  "- [ ] task",
  "- [x] done",
  "",
  "> quote",
  "",
  "| a | b |",
  "| - | - |",
  "| 1 | 2 |",
  "",
].join("\n");

test("reports ready with the bridge version", async ({ page }) => {
  await open(page);
  expect((await msgs(page)).find((m) => m.type === "ready")).toEqual({ type: "ready", version: 1 });
});

test("opening a note sends no change, and flush reports nothing new", async ({ page }) => {
  await open(page);
  await loadNote(page, SAMPLE);
  await page.waitForTimeout(600); // past the listener's debounce
  await send(page, { type: "flush", noteId: "n1", requestId: "r1" });
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "flushed")).toBe(true);
  const all = await msgs(page);
  expect(all.filter((m) => m.type === "change")).toEqual([]);
  expect(all.filter((m) => m.type === "inputSeen")).toEqual([]);
  const flushed = all.find((m) => m.type === "flushed");
  expect(flushed.markdown).toContain("# Heading");
});

test("typing sends inputSeen before the change, within ~250 ms", async ({ page }) => {
  await open(page);
  await loadNote(page, "Hello");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  const t0 = Date.now();
  await page.keyboard.type(" world");
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "change")).toBe(true);
  expect(Date.now() - t0).toBeLessThan(1500);
  const all = await msgs(page);
  const firstInput = all.findIndex((m) => m.type === "inputSeen");
  const firstChange = all.findIndex((m) => m.type === "change");
  expect(firstInput).toBeGreaterThanOrEqual(0);
  expect(firstInput).toBeLessThan(firstChange);
  await page.waitForTimeout(400);
  const last = (await msgs(page)).filter((m) => m.type === "change").at(-1);
  expect(last.markdown.trim()).toBe("Hello world");
});

test("flush sends keystrokes the debounce hasn't yet", async ({ page }) => {
  await open(page);
  await loadNote(page, "A");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  await page.keyboard.type("B");
  await send(page, { type: "flush", noteId: "n1", requestId: "r2" });
  const all = await msgs(page);
  const iChange = all.findIndex((m) => m.type === "change");
  const iFlushed = all.findIndex((m) => m.type === "flushed");
  expect(iChange).toBeGreaterThanOrEqual(0);
  expect(iChange).toBeLessThan(iFlushed);
  expect(all[iChange].markdown.trim()).toBe("AB");
});

test("format commands report input, change the text and light up the selection", async ({ page }) => {
  await open(page);
  await loadNote(page, "word");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  await send(page, { type: "command", noteId: "n1", command: { name: "heading", level: 2 } });
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "change").at(-1)?.markdown?.trim()).toBe("## word");
  const all = await msgs(page);
  expect(all.findIndex((m) => m.type === "inputSeen")).toBeLessThan(all.findIndex((m) => m.type === "change"));
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "selection").at(-1)?.active?.heading).toBe(2);
});

test("messages for another note are ignored; a new load replaces the note", async ({ page }) => {
  await open(page);
  await loadNote(page, "first", "n1");
  await send(page, { type: "command", noteId: "other", command: { name: "bold" } });
  await loadNote(page, "second", "n2");
  await expect(page.locator(".ProseMirror")).toHaveText("second");
  await page.waitForTimeout(400);
  expect((await msgs(page)).filter((m) => m.type === "change")).toEqual([]);
});

test("read-only notes can't be edited", async ({ page }) => {
  await open(page);
  await send(page, { type: "load", noteId: "n1", markdown: "locked", contentFormat: "markdown", readOnly: true, placeholder: "", focus: false });
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "loaded")).toBe(true);
  await page.click(".ProseMirror");
  await page.keyboard.type("x");
  await page.waitForTimeout(400);
  expect((await msgs(page)).filter((m) => m.type === "change")).toEqual([]);
  await expect(page.locator(".ProseMirror")).toHaveText("locked");
});

test("legacy HTML notes open as Markdown", async ({ page }) => {
  await open(page);
  await send(page, { type: "load", noteId: "h", markdown: "<p>Hi <strong>there</strong></p>", contentFormat: "html", readOnly: false, placeholder: "", focus: false });
  await expect(page.locator(".ProseMirror strong")).toHaveText("there");
});
