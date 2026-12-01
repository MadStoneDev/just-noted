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
  expect((await msgs(page)).find((m) => m.type === "ready")).toEqual({ type: "ready", version: 2 });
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

// ── Round 2 (Android test): tasks, soft break, Backspace join, bottom gap ────

const lastMd = async (page: Page) => (await msgs(page)).filter((m) => m.type === "change").at(-1)?.markdown?.trim();

async function checkboxPoint(page: Page, nth = 0) {
  return page.evaluate((i) => {
    const li = document.querySelectorAll("li[data-item-type='task']")[i] as HTMLElement;
    const r = li.getBoundingClientRect();
    return { x: r.left + 8, y: r.top + 14 };
  }, nth);
}

test("C9: tapping a task checkbox ticks it, reports input first, saves, and asks for a haptic", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [ ] buy milk\n- [ ] call home");
  const p = await checkboxPoint(page, 0);
  await page.touchscreen.tap(p.x, p.y);
  await expect.poll(() => lastMd(page)).toBe("- [x] buy milk\n- [ ] call home");
  const all = await msgs(page);
  expect(all.findIndex((m) => m.type === "inputSeen")).toBeLessThan(all.findIndex((m) => m.type === "change"));
  expect(all.some((m) => m.type === "haptic")).toBe(true);
  // Tapping the box doesn't put the caret in the editor (no keyboard).
  expect(await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror"))).toBe(false);
  await page.touchscreen.tap(p.x, p.y);
  await expect.poll(() => lastMd(page)).toBe("- [ ] buy milk\n- [ ] call home");
});

test("C9: a mouse click on the checkbox ticks it too (the web's path)", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [ ] one");
  const p = await checkboxPoint(page);
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => lastMd(page)).toBe("- [x] one");
});

test("17: swipe left on a task ticks it; again unticks; a short swipe doesn't", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [ ] water plants");
  const swipeLeft = (dist: number) =>
    page.evaluate((d) => {
      const li = document.querySelector("li[data-item-type='task'] > p") as HTMLElement;
      const r = li.getBoundingClientRect();
      const x0 = r.left + r.width * 0.6;
      const y = r.top + r.height / 2;
      const mk = (x: number) => new Touch({ identifier: 1, target: li, clientX: x, clientY: y });
      li.dispatchEvent(new TouchEvent("touchstart", { touches: [mk(x0)], changedTouches: [mk(x0)], bubbles: true, cancelable: true }));
      for (let i = 1; i <= 6; i++) {
        const t = mk(x0 - (d * i) / 6);
        li.dispatchEvent(new TouchEvent("touchmove", { touches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
      }
      const end = mk(x0 - d);
      li.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [end], bubbles: true, cancelable: true }));
    }, dist);
  await swipeLeft(30);
  await page.waitForTimeout(300);
  expect((await msgs(page)).filter((m) => m.type === "change")).toEqual([]);
  await swipeLeft(90);
  // The tick animation runs (class set right after the toggle, removed after it).
  expect(await page.evaluate(() => !!document.querySelector("li.jn-task-ticked"))).toBe(true);
  await expect.poll(() => lastMd(page)).toBe("- [x] water plants");
  await swipeLeft(90);
  await expect.poll(() => lastMd(page)).toBe("- [ ] water plants");
});

test("12: Gboard's Shift+Enter (beforeinput insertLineBreak) is a soft break in a paragraph and a bullet", async ({ page }) => {
  await open(page);
  for (const [md, expected] of [
    ["one", /^one(\\| {2})\ntwo$/],
    ["- one", /^- one(\\| {2})\n {2}two$/],
  ] as const) {
    await loadNote(page, md, `n-${md}`);
    await page.click(".ProseMirror");
    await page.keyboard.press("End");
    await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror")!;
      pm.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertLineBreak", bubbles: true, cancelable: true }));
    });
    await page.keyboard.type("two");
    await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "change" && m.noteId === `n-${md}`).at(-1)?.markdown?.trim()).toMatch(expected);
  }
});

test("12: desktop Shift+Enter still makes the same soft break", async ({ page }) => {
  await open(page);
  await loadNote(page, "one");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("two");
  await expect.poll(() => lastMd(page)).toMatch(/^one(\\| {2})\ntwo$/);
});

test("8: the line-break button inserts the same soft break", async ({ page }) => {
  await open(page);
  await loadNote(page, "one");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  await send(page, { type: "command", noteId: "n1", command: { name: "lineBreak" } });
  await page.keyboard.type("two");
  await expect.poll(() => lastMd(page)).toMatch(/^one(\\| {2})\ntwo$/);
});

/** Put the caret in the nth list item's first line (all `li > p` in order), at `offset`. */
async function caretInItem(page: Page, nth: number, offset = 0) {
  await page.evaluate(
    ([i, off]) => {
      const p = document.querySelectorAll(".ProseMirror li > p")[i];
      const r = document.createRange();
      r.setStart(p.firstChild ?? p, off);
      r.collapse(true);
      const s = window.getSelection()!;
      s.removeAllRanges();
      s.addRange(r);
    },
    [nth, offset] as const,
  );
  await page.focus(".ProseMirror");
}

test("11: Backspace at the start of a bullet: first removes the bullet, then joins onto the line above", async ({ page }) => {
  await open(page);
  await loadNote(page, "- one\n- two\n- three");
  await caretInItem(page, 1); // start of "two"
  await page.keyboard.press("Backspace");
  await expect.poll(() => lastMd(page)).toBe("- one\n\ntwo\n\n- three");
  await page.keyboard.press("Backspace");
  await expect.poll(() => lastMd(page)).toBe("- onetwo\n- three");
  await page.keyboard.type("+");
  await expect.poll(() => lastMd(page)).toBe("- one+two\n- three");
});

test("11: the same two steps on a task (the checkbox goes first) and in a numbered list (numbers carry on)", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [ ] a\n- [x] b\n- [ ] c", "t");
  await caretInItem(page, 1);
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "change" && m.noteId === "t").at(-1)?.markdown?.trim()).toBe("- [ ] a\n\nb\n\n- [ ] c");
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "change" && m.noteId === "t").at(-1)?.markdown?.trim()).toBe("- [ ] ab\n- [ ] c");

  await loadNote(page, "1. one\n2. two\n3. three", "o");
  await caretInItem(page, 1);
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "change" && m.noteId === "o").at(-1)?.markdown?.trim()).toBe("1. one\n\ntwo\n\n2. three");
  // On screen too: the last item still reads "2.".
  expect(await page.evaluate(() => [...document.querySelectorAll(".ProseMirror ol")].map((ol) => ol.getAttribute("start") ?? "1"))).toEqual(["1", "2"]);
});

test("Enter on a ticked task makes the new item unticked", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [x] buy milk");
  await caretInItem(page, 0, "buy milk".length);
  await page.keyboard.press("Enter");
  await page.keyboard.type("call home");
  await expect.poll(() => lastMd(page)).toBe("- [x] buy milk\n- [ ] call home");
  // In the middle of a ticked line: the part that moves down is unticked.
  await loadNote(page, "- [x] milkeggs", "n2");
  await caretInItem(page, 0, "milk".length);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "change" && m.noteId === "n2").at(-1)?.markdown?.trim()).toBe("- [x] milk\n- [ ] eggs");
});

test("Ctrl+Enter ticks and unticks the task at the caret, reporting input first", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [ ] one\n- [ ] two\n\nplain");
  await caretInItem(page, 1, 1);
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => lastMd(page)).toBe("- [ ] one\n- [x] two\n\nplain");
  const all = await msgs(page);
  expect(all.findIndex((m) => m.type === "inputSeen")).toBeLessThan(all.findIndex((m) => m.type === "change"));
  // The tick animation runs, as for a tap.
  expect(await page.evaluate(() => !!document.querySelector("li.jn-task-ticked"))).toBe(true);
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => lastMd(page)).toBe("- [ ] one\n- [ ] two\n\nplain");
  // The caret stayed put, and the text is untouched.
  await page.keyboard.type("!");
  await expect.poll(() => lastMd(page)).toBe("- [ ] one\n- [ ] t!wo\n\nplain");
  // Outside a task it does nothing.
  await page.evaluate(() => {
    const p = [...document.querySelectorAll(".ProseMirror > p")].find((el) => el.textContent === "plain")!;
    const r = document.createRange();
    r.setStart(p.firstChild!, 2);
    r.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(r);
  });
  await page.keyboard.press("Control+Enter");
  await page.waitForTimeout(400);
  expect(await lastMd(page)).toBe("- [ ] one\n- [ ] t!wo\n\nplain");
});

test("15: the checklist command turns lines into tasks and back", async ({ page }) => {
  await open(page);
  await loadNote(page, "- a\n- b");
  await page.click(".ProseMirror");
  await page.keyboard.press("Control+a");
  await send(page, { type: "command", noteId: "n1", command: { name: "checklist" } });
  await expect.poll(() => lastMd(page)).toBe("- [ ] a\n- [ ] b");
  await send(page, { type: "command", noteId: "n1", command: { name: "checklist" } });
  await expect.poll(() => lastMd(page)).toBe("- a\n- b");
  // Plain lines become a checklist too.
  await loadNote(page, "plain", "n2");
  await page.click(".ProseMirror");
  await send(page, { type: "command", noteId: "n2", command: { name: "checklist" } });
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "change" && m.noteId === "n2").at(-1)?.markdown?.trim()).toBe("- [ ] plain");
});

test("9/10: the space below the last line is small and doesn't change while scrolling", async ({ page }) => {
  await open(page);
  await send(page, { type: "theme", theme: { scheme: "light", colors: {}, fontSize: 18, bottomInset: 24 } });
  await loadNote(page, Array.from({ length: 80 }, (_, i) => `Line ${i + 1}`).join("\n\n"));
  const gap = () =>
    page.evaluate(() => {
      const blocks = document.querySelectorAll(".ProseMirror > *");
      const last = blocks[blocks.length - 1] as HTMLElement;
      const se = document.scrollingElement!;
      return Math.round(se.scrollHeight - (last.getBoundingClientRect().bottom + se.scrollTop));
    });
  const atTop = await gap();
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
  await page.waitForTimeout(100);
  const atBottom = await gap();
  await page.evaluate(() => window.scrollTo(0, 400));
  const mid = await gap();
  expect(atBottom).toBe(atTop);
  expect(mid).toBe(atTop);
  expect(atTop).toBeLessThanOrEqual(60);
});

test("14: wide tables are reported as horizontally scrollable regions", async ({ page }) => {
  await open(page);
  const wide = "| " + Array.from({ length: 12 }, (_, i) => `column ${i}`).join(" | ") + " |\n|" + " - |".repeat(12) + "\n| " + Array.from({ length: 12 }, () => "x").join(" | ") + " |";
  await loadNote(page, `Intro\n\n${wide}`);
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "hscrollRects").at(-1)?.rects?.length).toBe(1);
  const r = (await msgs(page)).filter((m) => m.type === "hscrollRects").at(-1).rects[0];
  expect(r.w).toBeGreaterThan(100);
  expect(r.h).toBeGreaterThan(20);
});

test("round 3, 2: blur (the drawer is opening) drops focus and clears the selection, and nothing refocuses", async ({ page }) => {
  await open(page);
  await loadNote(page, "select these words");
  await page.click(".ProseMirror");
  await page.keyboard.press("Control+A");
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe("select these words");
  await send(page, { type: "blur" });
  const state = await page.evaluate(() => ({
    focused: !!document.activeElement?.closest(".ProseMirror"),
    ranges: document.getSelection()?.rangeCount ?? 0,
    text: document.getSelection()?.toString() ?? "",
  }));
  expect(state).toEqual({ focused: false, ranges: 0, text: "" });
  // A later theme or remote load doesn't bring the selection (or the keyboard) back.
  await send(page, { type: "load", noteId: "n1", markdown: "select these words!", contentFormat: "markdown", readOnly: false, placeholder: "", focus: false });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => [!!document.activeElement?.closest(".ProseMirror"), document.getSelection()?.rangeCount ?? 0])).toEqual([false, 0]);
  expect((await msgs(page)).filter((m) => m.type === "blur").length).toBeGreaterThan(0);
});
