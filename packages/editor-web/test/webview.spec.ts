// The built WebView editor (dist/editor.html) in a real browser: the bridge
// protocol, "opening a note is never an edit", flush, and format commands.
// Run: npm run test:editor-webview (builds first).
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BRIDGE_VERSION } from "../src/bridge";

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
  expect((await msgs(page)).find((m) => m.type === "ready")).toEqual({ type: "ready", version: BRIDGE_VERSION });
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

// 0.5.7: ticking a box scrolled the note back to the caret (Android). A tap
// on a focused editor makes the WebView ask for the keyboard, and that
// scrolls the caret into view. Desktop Chromium has no soft keyboard, so these
// check each part of the fix with real touch input (CDP). WebKit (iOS) has no
// CDP: there the tap is Playwright's touchscreen tap, WebKit's own tap input.
async function realTap(page: Page, x: number, y: number) {
  if (page.context().browser()?.browserType().name() !== "chromium") {
    await page.touchscreen.tap(x, y);
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
  await page.waitForTimeout(30);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
const LONG_TASKS = `${Array.from({ length: 30 }, (_, i) => `Paragraph ${i}.`).join("\n\n")}\n\n- [ ] a\n- [ ] b\n- [ ] c\n\n${Array.from({ length: 30 }, (_, i) => `After ${i}.`).join("\n\n")}`;
async function scrollToTask(page: Page, nth: number) {
  await page.evaluate((i) => document.querySelectorAll("li[data-item-type='task']")[i].scrollIntoView({ block: "center" }), nth);
  await page.waitForTimeout(100);
  return page.evaluate(() => window.scrollY);
}

test("0.5.7: a tap that ticks ends there: no tap on the editor (no focus, no mouse events, no error)", async ({ page }) => {
  await open(page);
  await loadNote(page, LONG_TASKS);
  await scrollToTask(page, 1);
  await page.evaluate(() => {
    (window as any).__mouse = [];
    for (const t of ["mousedown", "mouseup", "click"]) window.addEventListener(t, () => (window as any).__mouse.push(t), true);
  });
  const p = await checkboxPoint(page, 1);
  await realTap(page, p.x, p.y);
  await expect.poll(() => checked(page, 1)).toBe("true");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__mouse)).toEqual([]);
  expect(await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror"))).toBe(false);
  // The swipe code reading the item the tap had just redrawn threw "Position -1 out of range".
  expect((await msgs(page)).filter((m) => m.type === "error")).toEqual([]);
});

test("0.5.7: right after a tick, a scroll the reader didn't make is put back", async ({ page }) => {
  await open(page);
  await loadNote(page, LONG_TASKS);
  const y = await scrollToTask(page, 1);
  expect(y).toBeGreaterThan(500);
  const p = await checkboxPoint(page, 1);
  // Stand-in for the WebView's own scroll to the caret, ~130 ms after the tap.
  await page.evaluate(() => setTimeout(() => window.scrollTo(0, 0), 130));
  await realTap(page, p.x, p.y);
  await page.waitForTimeout(400);
  expect(await checked(page, 1)).toBe("true");
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - y)).toBeLessThan(2);
  // Afterwards the reader scrolls freely again.
  await page.waitForTimeout(800);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("0.5.7: with the editor focused, a caret out of sight comes to the ticked task; one in sight stays", async ({ page }) => {
  await open(page);
  await loadNote(page, LONG_TASKS);
  // Caret at the top (keyboard up there), then the reader scrolls down to the tasks.
  const first = page.locator(".ProseMirror p").first();
  const fb = (await first.boundingBox())!;
  await realTap(page, fb.x + fb.width - 2, fb.y + fb.height / 2);
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains("ProseMirror"))).toBe(true);
  const y = await scrollToTask(page, 1);
  const p = await checkboxPoint(page, 1);
  await realTap(page, p.x, p.y);
  await expect.poll(() => checked(page, 1)).toBe("true");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => getSelection()?.anchorNode?.textContent)).toBe("b");
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - y)).toBeLessThan(2);
  // The caret (now on "b") is in sight: ticking "c" leaves it there.
  const q = await checkboxPoint(page, 2);
  await realTap(page, q.x, q.y);
  await expect.poll(() => checked(page, 2)).toBe("true");
  expect(await page.evaluate(() => getSelection()?.anchorNode?.textContent)).toBe("b");
});

// I4: swipes are sent through Chromium's real touch input (CDP
// Input.dispatchTouchEvent on the Pixel 7 profile: the Android System
// WebView's engine), not TouchEvents dispatched by hand. Real input goes
// through touch-action, passive listeners and the gesture/scroll decision,
// and its touchmove / touchend go to the element the touch STARTED on. When
// the swipe styled the item by hand, ProseMirror redrew it, the element under
// the finger left the document, and the rest of the swipe never reached the
// editor: the item didn't follow the finger and never ticked. Hand-made
// TouchEvents (the old test) can't show that.
async function realSwipe(
  page: Page,
  selector: string,
  dx: number,
  opts: { dy?: number; steps?: number; check?: () => Promise<void> } = {},
) {
  const box = (await page.locator(selector).first().boundingBox())!;
  const x0 = box.x + Math.min(box.width * 0.6, box.width - 4);
  const y0 = box.y + box.height / 2;
  const steps = opts.steps ?? 12;
  if (page.context().browser()?.browserType().name() !== "chromium") {
    await touchEventSwipe(page, x0, y0, dx, opts.dy ?? 0, steps, opts.check);
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  const at = (i: number) => [{ x: x0 + (dx * i) / steps, y: y0 + ((opts.dy ?? 0) * i) / steps, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
    await page.waitForTimeout(16); // a frame apart, so moves aren't merged
  }
  await opts.check?.();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
/**
 * WebKit (iOS) stand-in for realSwipe: Playwright has no touch-move input for
 * WebKit (only a tap), so the swipe is touch events dispatched in the page, as
 * WebKit delivers a real one: every move and the end go to the element the
 * touch started on, even after it has left the document. What this can't
 * show is the browser's own gesture choice (touch-action, scrolling).
 */
async function touchEventSwipe(
  page: Page,
  x0: number,
  y0: number,
  dx: number,
  dy: number,
  steps: number,
  check?: () => Promise<void>,
) {
  const send = (type: string, x: number, y: number) =>
    page.evaluate(
      ([type, x, y]) => {
        const w = window as any;
        if (type === "touchstart") w.__swipeTarget = document.elementFromPoint(x as number, y as number);
        const target = w.__swipeTarget as Element;
        // Playwright's Linux WebKit won't construct Touch / TouchEvent ("Illegal
        // constructor"), so the event is built by hand with what a real one carries.
        const touch = { identifier: 1, target, clientX: x as number, clientY: y as number, pageX: (x as number) + scrollX, pageY: (y as number) + scrollY };
        const active = type === "touchend" ? [] : [touch];
        const ev = new Event(type as string, { bubbles: true, cancelable: true, composed: true });
        for (const [k, v] of [["touches", active], ["targetTouches", active], ["changedTouches", [touch]]] as const) {
          Object.defineProperty(ev, k, { value: v });
        }
        target.dispatchEvent(ev);
      },
      [type, x, y] as const,
    );
  await send("touchstart", x0, y0);
  for (let i = 1; i <= steps; i++) {
    await send("touchmove", x0 + (dx * i) / steps, y0 + (dy * i) / steps);
    await page.waitForTimeout(16);
  }
  await check?.();
  await send("touchend", x0 + dx, y0 + dy);
}
const checked = (page: Page, nth = 0) =>
  page.evaluate((i) => document.querySelectorAll("li[data-item-type='task']")[i]?.getAttribute("data-checked"), nth);

test("17 / I4: swipe left on a task ticks it (real touch input); again unticks; a short swipe doesn't", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [ ] water plants");
  const task = "li[data-item-type='task'] > p";

  await realSwipe(page, task, -30);
  await page.waitForTimeout(300);
  expect(await checked(page)).toBe("false");
  expect((await msgs(page)).filter((m) => m.type === "change")).toEqual([]);

  // While swiping: the item follows the finger and the element under it stays in the document.
  await page.evaluate(() => ((window as any).__p = document.querySelector("li[data-item-type='task'] > p")));
  await realSwipe(page, task, -96, {
    check: async () => {
      const st = await page.evaluate(() => ({
        connected: (window as any).__p.isConnected,
        transform: (document.querySelector("li[data-item-type='task']") as HTMLElement).style.transform,
      }));
      expect(st.connected).toBe(true);
      expect(st.transform).toMatch(/translateX\(-\d/);
    },
  });
  await expect.poll(() => checked(page)).toBe("true");
  await expect.poll(() => lastMd(page)).toBe("- [x] water plants");
  // It slides back and the decoration goes.
  await expect.poll(() => page.evaluate(() => (document.querySelector("li[data-item-type='task']") as HTMLElement).style.transform || "")).toBe("");

  await realSwipe(page, task, -96);
  await expect.poll(() => lastMd(page)).toBe("- [ ] water plants");
});

test("I4: any task item swipes: second item, nested, next to bullets, in a long scrolled note, with the keyboard up", async ({ page }) => {
  await open(page);
  const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}.`).join("\n\n");
  await loadNote(page, `${filler}\n\n- [ ] first\n- [ ] second\n  - [ ] nested\n- plain bullet\n- [ ] after a bullet\n`);
  await page.evaluate(() => document.querySelectorAll("li[data-item-type='task']")[3].scrollIntoView({ block: "center" }));
  // Keyboard up: the editor has focus (a tap at the end of a paragraph).
  const para = page.locator(".ProseMirror p").first();
  await para.scrollIntoViewIfNeeded();
  const pb = (await para.boundingBox())!;
  await page.touchscreen.tap(pb.x + pb.width - 2, pb.y + pb.height / 2);
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains("ProseMirror"))).toBe(true);

  const items = ["first", "second", "nested", "after a bullet"];
  for (const [i, text] of items.entries()) {
    const sel = `li[data-item-type='task']:has(> p:text-is("${text}")) > p`;
    await page.locator(sel).scrollIntoViewIfNeeded();
    await realSwipe(page, sel, -96);
    await expect.poll(() => checked(page, i), { message: text }).toBe("true");
  }
  // The plain bullet is left alone.
  expect(await lastMd(page)).toContain("- plain bullet");
});

test("I4: a vertical drag on a task scrolls and doesn't tick", async ({ page }) => {
  await open(page);
  const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}.`).join("\n\n");
  await loadNote(page, `- [ ] stays unticked\n\n${filler}`);
  await realSwipe(page, "li[data-item-type='task'] > p", -10, { dy: -160 });
  await page.waitForTimeout(300);
  expect(await checked(page)).toBe("false");
  expect((await msgs(page)).filter((m) => m.type === "change")).toEqual([]);
});

test("12: Gboard's Shift+Enter (beforeinput insertLineBreak) is a soft break in a paragraph and a bullet", async ({ page }) => {
  await open(page);
  for (const [md, expected] of [
    ["one", /^one(\\| {2})\ntwo$/],
    ["- one", /^- one(\\| {2})\n {2}two$/],
  ] as const) {
    await loadNote(page, md, `n-${md}`);
    // The caret at the end of the one line, set directly (click + End raced the
    // selection change after loading a second note: docs/tickets/flaky-webview-gboard-shift-enter-test.md).
    await page.waitForFunction(() => document.querySelector(".ProseMirror p")?.textContent === "one");
    await page.evaluate(() => {
      const p = document.querySelector(".ProseMirror p")!;
      const r = document.createRange();
      r.setStart(p.firstChild!, (p.textContent ?? "").length);
      r.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(r);
    });
    await page.focus(".ProseMirror");
    await expect.poll(() => page.evaluate(() => window.getSelection()?.anchorOffset)).toBe(3);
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

/**
 * Put the caret in the nth element matching `selector` (a text block) at
 * `offset` ("end": after its last character), and make sure the editor itself
 * holds it before the test goes on. Bridge commands act on ProseMirror's
 * selection, which follows the DOM's on the next selectionchange; click + End
 * raced that (docs/tickets/flaky-webview-line-break-button-test.md,
 * flaky-webview-checklist-off-test.md). So: focus first (the editor puts its
 * own selection back on focus), then set the range and wait for the
 * selectionchange that ProseMirror reads, and check the caret stayed put.
 */
async function caretAt(page: Page, selector: string, nth: number, offset: number | "end") {
  await page.waitForFunction(([sel, i]) => document.querySelectorAll(sel).length > i, [selector, nth] as const);
  await page.focus(".ProseMirror");
  await page.waitForTimeout(50);
  const want = await page.evaluate(
    async ([sel, i, off]) => {
      const el = document.querySelectorAll(sel)[i];
      const text = el.firstChild ?? el;
      const at = off === "end" ? (el.textContent ?? "").length : off;
      const seen = new Promise<void>((res) => document.addEventListener("selectionchange", () => setTimeout(res, 0), { once: true }));
      const r = document.createRange();
      r.setStart(text, at);
      r.collapse(true);
      const s = window.getSelection()!;
      s.removeAllRanges();
      s.addRange(r);
      await seen;
      return { text: el.textContent, at };
    },
    [selector, nth, offset] as const,
  );
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => ({ text: getSelection()?.anchorNode?.textContent, at: getSelection()?.anchorOffset }))).toEqual(want);
}

test("8: the line-break button inserts the same soft break", async ({ page }) => {
  await open(page);
  await loadNote(page, "one");
  await caretAt(page, ".ProseMirror p", 0, "end");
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
  // The tick animation's class is short-lived: record that it appeared, rather
  // than looking for it afterwards (a slow run had already removed it).
  await page.evaluate(() => {
    const w = window as unknown as { __ticked: boolean };
    w.__ticked = false;
    new MutationObserver(() => {
      if (document.querySelector("li.jn-task-ticked")) w.__ticked = true;
    }).observe(document.querySelector(".ProseMirror")!, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
  });
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => lastMd(page)).toBe("- [ ] one\n- [x] two\n\nplain");
  const all = await msgs(page);
  expect(all.findIndex((m) => m.type === "inputSeen")).toBeLessThan(all.findIndex((m) => m.type === "change"));
  // The tick animation runs, as for a tap.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ticked: boolean }).__ticked)).toBe(true);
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
  // Off again: plain lines, not bullets (round 4).
  await expect.poll(() => lastMd(page)).toBe("a\n\nb");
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

// ── Round 4 ─────────────────────────────────────────────────────────────────

const lastChange = async (page: Page) => (await msgs(page)).filter((m) => m.type === "change").at(-1)?.markdown?.trim();

test("checklist off: tasks become plain lines, not bullets", async ({ page }) => {
  await open(page);
  await loadNote(page, "- [ ] one\n- [ ] two");
  await caretAt(page, ".ProseMirror li > p", 1, "end");
  await send(page, { type: "command", noteId: "n1", command: { name: "checklist" } });
  await expect.poll(() => lastChange(page)).toBe("- [ ] one\n\ntwo");
});

test("indent / outdent availability is reported with the selection", async ({ page }) => {
  await open(page);
  await loadNote(page, "para\n\n- first\n- second");
  const active = async () => (await msgs(page)).filter((m) => m.type === "selection").at(-1)?.active;
  await page.click("text=second");
  await expect.poll(async () => (await active())?.canIndent).toBe(true);
  await page.click("text=first");
  await expect.poll(async () => (await active())?.canIndent).toBe(false);
  expect((await active())?.canOutdent).toBe(true);
  await page.click("text=para");
  await expect.poll(async () => (await active())?.canOutdent).toBe(false);
});

test("caps lock hint: 3 capitals after Shift+Enter, hidden by a lowercase letter", async ({ page }) => {
  await open(page);
  await loadNote(page, "Hello");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("ABC");
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "capsHint").map((m) => m.show)).toEqual([true]);
  await page.keyboard.type("d");
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "capsHint").map((m) => m.show)).toEqual([true, false]);
  // Not again until the next soft break.
  await page.keyboard.type(" XYZ");
  await page.waitForTimeout(100);
  expect((await msgs(page)).filter((m) => m.type === "capsHint").length).toBe(2);
});

test("keyboard insert of Markdown (Gboard clipboard) is converted; plain typing isn't", async ({ page }) => {
  await open(page);
  await loadNote(page, "");
  await page.click(".ProseMirror");
  // One insertText carrying the whole clip, as Gboard's clipboard strip sends it.
  await page.keyboard.insertText("# Title\n- milk\n- **eggs**");
  await expect.poll(() => lastChange(page)).toBe("# Title\n\n- milk\n- **eggs**");
  await page.keyboard.press("Enter");
  await page.keyboard.type("1. not a list *here");
  await page.waitForTimeout(400);
  expect(await page.locator(".ProseMirror h1").count()).toBe(1);
});

test("link popover data: caret in a link reports it; edit and unlink go through the editor", async ({ page }) => {
  await open(page);
  await loadNote(page, "See [the docs](https://example.com/docs) now");
  await page.click("text=docs");
  const linkMsg = async () => (await msgs(page)).filter((m) => m.type === "link").at(-1)?.link;
  await expect.poll(async () => (await linkMsg())?.href).toBe("https://example.com/docs");
  expect((await linkMsg()).text).toBe("the docs");
  expect((await linkMsg()).rect.h).toBeGreaterThan(0);
  await send(page, { type: "linkEdit", noteId: "n1", href: "https://x.io", text: "guide" });
  await expect.poll(() => lastChange(page)).toBe("See [guide](https://x.io) now");
  await send(page, { type: "unlink", noteId: "n1" });
  await expect.poll(() => lastChange(page)).toBe("See guide now");
  await expect.poll(async () => await linkMsg()).toBeNull();
});

test("replaceContent (restore a version) is an edit: inputSeen, then the change", async ({ page }) => {
  await open(page);
  await loadNote(page, "current text");
  await send(page, { type: "replaceContent", noteId: "n1", markdown: "# Older\n\nversion" });
  await expect.poll(() => lastChange(page)).toBe("# Older\n\nversion");
  const all = await msgs(page);
  expect(all.findIndex((m) => m.type === "inputSeen")).toBeLessThan(all.findIndex((m) => m.type === "change"));
});

test("load with a view restores the caret and scroll without focusing; viewState is reported", async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 400, height: 300 });
  const long = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n");
  await send(page, { type: "load", noteId: "n2", markdown: long, contentFormat: "markdown", readOnly: false, placeholder: "", focus: false, view: { scrollY: 900, anchor: 30, head: 30 } });
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(800);
  expect(await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror"))).toBe(false);
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "viewState").at(-1)?.view?.scrollY).toBe(400);
});

test("going to the background hands over unsent keystrokes on its own", async ({ page }) => {
  await open(page);
  await loadNote(page, "A");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  await page.keyboard.type("B");
  // Straight away: no flush message from the app, just the page being hidden.
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  expect(await lastChange(page)).toBe("AB");
});

test("exportHtml: the note as HTML for PDF and print (only for the open note)", async ({ page }) => {
  await open(page);
  await loadNote(page, "# Title\n\nSome **bold**.\n\n- [x] done\n");
  await send(page, { type: "exportHtml", noteId: "n1", requestId: "h1" });
  await send(page, { type: "exportHtml", noteId: "other", requestId: "h2" });
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "html").length).toBe(2);
  const [a, b] = (await msgs(page)).filter((m) => m.type === "html");
  expect(a).toMatchObject({ noteId: "n1", requestId: "h1" });
  expect(a.html).toContain("<h1");
  expect(a.html).toContain("<strong>bold</strong>");
  expect(a.html).toContain('data-checked="true"');
  expect(b).toEqual({ type: "html", noteId: "other", requestId: "h2", html: null });
});

// ── The top of the note (bridge.ts NoteHeader) ─────────────────────────────
const HEADER = {
  noteId: "n1",
  title: "A long note",
  editable: true,
  placeholder: "Untitled",
  banner: [],
  status: { text: "Synced · edited just now", dot: "green", dotLabel: "Synced. Sync status" },
};

test("header: renaming reports focus, input and done; it scrolls with the note and says when the title is out of sight", async ({ page }) => {
  await open(page);
  await loadNote(page, Array.from({ length: 80 }, (_, i) => `Line ${i}`).join("\n\n"));
  await send(page, { type: "header", header: HEADER });
  const title = page.locator("#title");
  await expect(title).toHaveValue("A long note");
  await expect(page.getByRole("button", { name: "Synced. Sync status" })).toBeVisible();
  const box = await page.getByRole("button", { name: "Synced. Sync status" }).boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);

  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press("Enter");
  const all = await msgs(page);
  expect(all.some((m) => m.type === "titleFocus" && m.noteId === "n1")).toBe(true);
  expect(all.filter((m) => m.type === "titleInput").at(-1)).toEqual({ type: "titleInput", noteId: "n1", title: "A long note!" });
  expect(all.filter((m) => m.type === "titleDone").at(-1)).toEqual({ type: "titleDone", noteId: "n1", title: "A long note!" });
  // Renaming is not an edit of the note.
  expect(all.filter((m) => m.type === "inputSeen" || m.type === "change")).toEqual([]);

  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "titleCollapsed").at(-1)?.collapsed).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => (await msgs(page)).filter((m) => m.type === "titleCollapsed").at(-1)?.collapsed).toBe(false);

  await page.getByRole("button", { name: "Synced. Sync status" }).click();
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "statusTap")).toBe(true);
});

test("header: a shared note's title is read-only text; the banner shows; a local note has no dot", async ({ page }) => {
  await open(page);
  await loadNote(page, "Hello");
  await send(page, { type: "header", header: { ...HEADER, editable: false, title: "Theirs", banner: ["Shared by @ann · Can view"], status: { text: "edited 2h ago", dot: null, dotLabel: "" } } });
  await expect(page.locator("#title")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Theirs" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Shared by @ann · Can view");
  await expect(page.locator("#dot")).toBeHidden();
  await send(page, { type: "header", header: null });
  await expect(page.locator("#head")).toBeHidden();
});

test("header: a remote rename never overwrites the title while it's being typed in", async ({ page }) => {
  await open(page);
  await loadNote(page, "Hello");
  await send(page, { type: "header", header: HEADER });
  await page.locator("#title").click();
  await page.keyboard.type("x");
  await send(page, { type: "header", header: { ...HEADER, title: "Someone else's" } });
  await expect(page.locator("#title")).not.toHaveValue("Someone else's");
  await page.keyboard.press("Enter");
  await send(page, { type: "header", header: { ...HEADER, title: "Someone else's" } });
  await expect(page.locator("#title")).toHaveValue("Someone else's");
});

test("typing always has the app told the text is focused, even after a blur with no focus after it", async ({ page }) => {
  await open(page);
  await loadNote(page, "Buy");
  await page.click(".ProseMirror");
  const last = async () => (await msgs(page)).filter((m) => m.type === "focus" || m.type === "blur").at(-1)?.type;
  await expect.poll(last).toBe("focus");
  // WebKit sends this to the page when the app leaves the screen; the element keeps the focus.
  await page.evaluate(() => document.querySelector(".ProseMirror")!.dispatchEvent(new FocusEvent("blur")));
  await expect.poll(last).toBe("blur");
  await page.keyboard.type(" milk");
  await expect.poll(last).toBe("focus");
  expect((await msgs(page)).filter((m) => m.type === "focus")).toHaveLength(2);
});

test("spoken words asked for from the title go into the text, at its end or last caret", async ({ page }) => {
  await open(page);
  await loadNote(page, "Buy today");
  await send(page, { type: "header", header: { noteId: "n1", title: "Shop", placeholder: "Untitled", editable: true, banner: [], status: null } });
  await page.click("#title");
  await expect.poll(async () => (await msgs(page)).at(-1)?.type).toBe("titleFocus");
  await send(page, { type: "blur" }); // the speak sheet opens
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "titleDone")).toBe(true);
  expect(await insertWords(page, "and tomorrow")).toBe(true);
  // No caret in the text yet: a paragraph of their own at the end.
  expect(await lastMarkdown(page)).toBe("Buy today\n\nand tomorrow");
  await expect(page.locator("#title")).toHaveValue("Shop");
});

// ── Speak into this note (bridge `insertText`) ─────────────────────────────
const insertWords = async (page: Page, text: string, noteId = "n1") => {
  const requestId = `i${Math.random()}`;
  await send(page, { type: "insertText", noteId, requestId, text });
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "textInserted" && m.requestId === requestId)).toBe(true);
  return (await msgs(page)).find((m) => m.type === "textInserted" && m.requestId === requestId).ok as boolean;
};
const lastMarkdown = async (page: Page) => (await msgs(page)).filter((m) => m.type === "change").at(-1)?.markdown.trim();
const undo = (page: Page) => send(page, { type: "command", noteId: "n1", command: { name: "undo" } });

test("spoken words go in where the caret was, after the app has blurred the editor", async ({ page }) => {
  await open(page);
  await loadNote(page, "Buy today");
  await page.click(".ProseMirror");
  await page.keyboard.press("Home");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  // Straight away: the editor hears of a moved caret late (selectionchange is async), and must still use it.
  await send(page, { type: "blur" }); // the speak sheet opens
  expect(await insertWords(page, "milk and eggs")).toBe(true);
  // Reported as an edit (input first), so it saves.
  expect(await lastMarkdown(page)).toBe("Buy milk and eggs today");
  const all = await msgs(page);
  expect(all.findIndex((m) => m.type === "inputSeen")).toBeLessThan(all.findIndex((m) => m.type === "change"));
});

test("spoken words are one undo step, apart from the typing just before and after", async ({ page }) => {
  await open(page);
  await loadNote(page, "Note:");
  await page.click(".ProseMirror");
  await page.keyboard.press("End");
  await page.keyboard.type(" typed");
  await insertWords(page, "several spoken words. In two sentences.");
  await page.keyboard.type("!!");
  await undo(page);
  await expect(page.locator(".ProseMirror")).toHaveText("Note: typed several spoken words. In two sentences.");
  await undo(page);
  await expect(page.locator(".ProseMirror")).toHaveText("Note: typed");
  await send(page, { type: "command", noteId: "n1", command: { name: "redo" } });
  await expect(page.locator(".ProseMirror")).toHaveText("Note: typed several spoken words. In two sentences.");
});

test("no caret yet: spoken words go at the end of the note", async ({ page }) => {
  await open(page);
  await loadNote(page, "First line\n\nLast line");
  expect(await insertWords(page, "Spoken at the end")).toBe(true);
  expect(await lastMarkdown(page)).toBe("First line\n\nLast line\n\nSpoken at the end");
});

test("spoken words are refused, not misplaced, in another note or a read-only one", async ({ page }) => {
  await open(page);
  await loadNote(page, "Mine");
  expect(await insertWords(page, "words", "other")).toBe(false);
  await send(page, { type: "readOnly", noteId: "n1", readOnly: true });
  expect(await insertWords(page, "words")).toBe(false);
  await expect(page.locator(".ProseMirror")).toHaveText("Mine");
});

// The app asking after an unanswered request (apps/mobile/src/editor/spoken-insert.ts).
const answersFor = async (page: Page, requestId: string) =>
  (await msgs(page)).filter((m) => m.type === "textInserted" && m.requestId === requestId).map((m) => m.ok as boolean);

test("spoken words asked after once they're in: yes again, and not put in twice", async ({ page }) => {
  await open(page);
  await loadNote(page, "Note");
  await send(page, { type: "insertText", noteId: "n1", requestId: "late", text: "spoken" });
  await send(page, { type: "cancelInsert", noteId: "n1", requestId: "late" });
  await send(page, { type: "insertText", noteId: "n1", requestId: "late", text: "spoken" });
  await expect.poll(() => answersFor(page, "late")).toEqual([true, true, true]);
  expect(await page.locator(".ProseMirror").innerText()).toBe("Note\n\nspoken");
});

test("spoken words asked after before they're in: no, and they never go in", async ({ page }) => {
  await open(page);
  await loadNote(page, "Note");
  await send(page, { type: "cancelInsert", noteId: "n1", requestId: "early" });
  await send(page, { type: "insertText", noteId: "n1", requestId: "early", text: "spoken" });
  await expect.poll(() => answersFor(page, "early")).toEqual([false, false]);
  await expect(page.locator(".ProseMirror")).toHaveText("Note");
});
