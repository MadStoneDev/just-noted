// Enter in lists, as iPad / iPhone Safari delivers it (the "ipad" / "webkit"
// projects; PW_WEBKIT=1) and, as a check that nothing changed there, in the
// Android profile (chromium).
//
// On iOS ProseMirror leaves Enter's keydown to WebKit, which announces the new
// line as a cancelable beforeinput "insertParagraph" and then edits the DOM.
// At the end of the last list item that DOM change used to be read as an
// empty paragraph after the list ("- item\n\n&nbsp;") instead of a new item.
//
// Two ways in, both as close to the device as Playwright gets:
//  - "hardware keyboard": a real key press. In WebKit with the iPad profile
//    (an iOS user agent) this takes ProseMirror's iOS path exactly as Safari
//    does: keydown left alone, WebKit's own beforeinput, then its DOM edit.
//  - "on-screen keyboard": no keydown at all (iOS keyboards often send none,
//    or a 229 during autocorrect), only WebKit's beforeinput; if nothing
//    cancels it, WebKit's default insertParagraph runs, as on the device.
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
const lastMd = async (page: Page) => (await msgs(page)).filter((m) => m.type === "change").at(-1)?.markdown as string | undefined;

/** The markdown the editor would save now (flush), untrimmed. */
async function flushed(page: Page, noteId = "n1"): Promise<string> {
  const requestId = `r${Date.now()}${Math.random()}`;
  await send(page, { type: "flush", noteId, requestId });
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "flushed" && m.requestId === requestId)).toBe(true);
  const m = (await msgs(page)).find((x) => x.type === "flushed" && x.requestId === requestId);
  return m.markdown ?? (await lastMd(page)) ?? "";
}

/** Tap the nth list item's text, then put the caret at `offset` (default: its end). */
async function caretInItem(page: Page, nth: number, offset?: number) {
  await page.locator(".ProseMirror li > p").nth(nth).tap();
  // Let the tap's own caret placement land first, so it can't undo ours.
  await page.waitForTimeout(250);
  await page.evaluate(
    ([i, off]) => {
      const p = document.querySelectorAll(".ProseMirror li > p")[i];
      const text = p.firstChild ?? p;
      const r = document.createRange();
      r.setStart(text, off ?? (p.textContent ?? "").length);
      r.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(r);
    },
    [nth, offset ?? null] as const,
  );
  if (offset !== undefined) {
    await expect.poll(() => page.evaluate(() => window.getSelection()?.anchorOffset)).toBe(offset);
  }
  await page.waitForTimeout(100);
}

type Way = "hardware keyboard" | "on-screen keyboard";

async function enter(page: Page, way: Way) {
  if (way === "hardware keyboard") {
    await page.keyboard.press("Enter");
  } else {
    await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror") as HTMLElement;
      const e = new InputEvent("beforeinput", { inputType: "insertParagraph", bubbles: true, cancelable: true });
      if (pm.dispatchEvent(e)) document.execCommand("insertParagraph");
    });
  }
  // Past ProseMirror's iOS Enter fallback (200 ms): it must not add a second line.
  await page.waitForTimeout(300);
}

for (const way of ["hardware keyboard", "on-screen keyboard"] as const) {
  test.describe(`Enter in lists (${way})`, () => {
    test.beforeEach(({ browserName }) => {
      // Android has no beforeinput-only Enter; its path is the key press.
      test.skip(way === "on-screen keyboard" && browserName !== "webkit", "iOS keyboards only");
    });

    test("at the end of the last bullet: a new bullet, not a paragraph after the list", async ({ page }) => {
      await open(page);
      await loadNote(page, "- one\n- last items entered");
      await caretInItem(page, 1);
      await enter(page, way);
      await page.keyboard.type("three");
      await expect.poll(() => lastMd(page)).toBe("- one\n- last items entered\n- three\n");
      expect(await page.locator(".ProseMirror > ul > li").count()).toBe(3);
    });

    test("in a numbered list: the next number", async ({ page }) => {
      await open(page);
      await loadNote(page, "1. one\n2. two");
      await caretInItem(page, 1);
      await enter(page, way);
      await page.keyboard.type("three");
      await expect.poll(() => lastMd(page)).toBe("1. one\n2. two\n3. three\n");
    });

    test("in a task list: a new unticked task, also after a ticked one", async ({ page }) => {
      await open(page);
      await loadNote(page, "- [ ] one\n- [x] two");
      await caretInItem(page, 1);
      await enter(page, way);
      await page.keyboard.type("three");
      await expect.poll(() => lastMd(page)).toBe("- [ ] one\n- [x] two\n- [ ] three\n");
    });

    test("in the middle of an item: splits it", async ({ page }) => {
      await open(page);
      await loadNote(page, "- onetwo\n- three");
      await caretInItem(page, 0, 3);
      await enter(page, way);
      await expect.poll(() => lastMd(page)).toBe("- one\n- two\n- three\n");
    });

    test("on an empty item: ends the list, and nothing stray is saved", async ({ page }) => {
      await open(page);
      await loadNote(page, "- one");
      await caretInItem(page, 0);
      await enter(page, way);
      await enter(page, way);
      // The caret is in a paragraph after the list; the note is just the list.
      expect(await page.evaluate(() => {
        const sel = window.getSelection()!;
        const el = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
        return el?.closest("li, p")?.tagName;
      })).toBe("P");
      expect(await flushed(page)).toBe("- one\n");
      await page.keyboard.type("after");
      await expect.poll(() => lastMd(page)).toBe("- one\n\nafter\n");
    });

    test("on an empty task: ends the task list", async ({ page }) => {
      await open(page);
      await loadNote(page, "- [ ] one");
      await caretInItem(page, 0);
      await enter(page, way);
      await enter(page, way);
      await page.keyboard.type("after");
      await expect.poll(() => lastMd(page)).toBe("- [ ] one\n\nafter\n");
    });

    test("in a paragraph: still a new paragraph, once", async ({ page }) => {
      await open(page);
      await loadNote(page, "first");
      await page.locator(".ProseMirror p").first().tap();
      await page.keyboard.press("End");
      await enter(page, way);
      await page.keyboard.type("second");
      await expect.poll(() => lastMd(page)).toBe("first\n\nsecond\n");
    });
  });
}

test("a note saved with a stray empty line after its list opens and saves without it", async ({ page }) => {
  await open(page);
  await loadNote(page, "- last items entered\n\n&nbsp;\n");
  await caretInItem(page, 0);
  await page.keyboard.type("!");
  await expect.poll(() => lastMd(page)).toBe("- last items entered!\n");
});
