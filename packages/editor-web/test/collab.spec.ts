// Live collaboration in the built WebView editor (milestone e): two editors
// on the same note, joined to the same Yjs room over the LOCAL Supabase
// Realtime (.env.e2e), exactly as the app's WebView joins the website's room.
// The app's side of the bridge (collabLoad / collabSave) is faked in the page.
// Skipped when the local stack isn't running.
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
  return Object.fromEntries(
    readFileSync(p, "utf8")
      .split("\n")
      .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => [m[1], m[2].replace(/^"|"$/g, "")]),
  );
}
const env = e2eEnv();
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

async function stackUp(): Promise<boolean> {
  if (!URL_ || !ANON) return false;
  try {
    const r = await fetch(`${URL_}/rest/v1/`, { headers: { apikey: ANON }, signal: AbortSignal.timeout(3000) });
    return r.status < 500;
  } catch {
    return false;
  }
}

async function openEditor(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as any;
    w.__msgs = [];
    w.__saved = [];
    w.ReactNativeWebView = {
      postMessage: (s: string) => {
        const m = JSON.parse(s);
        w.__msgs.push(m);
        // The app's side of the collab bridge: no stored doc yet; saves kept.
        if (m.type === "collabLoad") {
          setTimeout(() => w.__jn.receive({ type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: true, state: w.__serverState ?? null, localStates: w.__localStates ?? [] }), 10);
        }
        if (m.type === "collabSave") {
          w.__saved.push(m.state);
          (w.__savedFor ??= []).push(m.noteId);
          setTimeout(() => w.__jn.receive({ type: "collabSaved", noteId: m.noteId, requestId: m.requestId, state: null }), 10);
        }
      },
    };
  });
  await page.route("http://localhost:4799/", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await page.goto("http://localhost:4799/");
  await expect.poll(() => page.evaluate(() => (window as any).__msgs.some((m: any) => m.type === "ready"))).toBe(true);
  return page;
}

const msgs = (page: Page) => page.evaluate(() => (window as any).__msgs as any[]);
const text = (page: Page) => page.evaluate(() => document.querySelector(".ProseMirror")?.textContent ?? "");

async function loadCollab(page: Page, noteId: string, markdown: string, name: string) {
  await page.evaluate(
    ({ noteId, markdown, name, url, anon }) =>
      (window as any).__jn.receive({
        type: "load",
        noteId,
        markdown,
        contentFormat: "markdown",
        readOnly: false,
        placeholder: "",
        focus: false,
        collab: {
          roomKey: noteId,
          user: { name, color: "#0FB8B0" },
          realtime: { url, apiKey: anon, accessToken: null },
          editableWhileUnavailable: false,
        },
      }),
    { noteId, markdown, name, url: URL_, anon: ANON },
  );
  await expect.poll(async () => (await msgs(page)).some((m) => m.type === "collabState" && m.noteId === noteId && m.state === "ready"), { timeout: 15_000 }).toBe(true);
}

async function typeAtEnd(page: Page, s: string) {
  await page.click(".ProseMirror");
  await page.keyboard.press("Control+End");
  await page.keyboard.type(s, { delay: 20 });
}

// The page is served from a made-up origin; Chromium's local-network checks
// would stop it reaching the loopback Supabase (the app's WebView talks to
// the public production host, which isn't affected).
// Chromium flags: WebKit refuses to launch with them, and has no such checks.
test.use({
  launchOptions: [
    async ({ browserName }, use) =>
      use(browserName === "chromium" ? { args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"] } : {}),
    { scope: "worker" },
  ],
});

test.describe("live collaboration", () => {
  test.beforeAll(async () => {
    test.skip(!(await stackUp()), "local Supabase (.env.e2e) not running");
  });

  test("two editors merge each other's typing live; peers' edits are reported as remote", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    try {
      const a = await openEditor(ctxA);
      const b = await openEditor(ctxB);
      const noteId = randomUUID();
      await loadCollab(a, noteId, "Shared start", "ann");
      await loadCollab(b, noteId, "Shared start", "bob");

      await typeAtEnd(a, " from A");
      await expect.poll(() => text(b), { timeout: 5_000 }).toContain("Shared start from A");
      await a.waitForTimeout(2000); // A's own doc save has gone
      const aSavesBefore = await a.evaluate(() => (window as any).__saved.length);
      await typeAtEnd(b, " and B");
      await expect.poll(() => text(a), { timeout: 5_000 }).toContain("from A and B");
      // A only watched B's edit: it saves no doc for it (B saves its own).
      await a.waitForTimeout(2500);
      expect(await a.evaluate(() => (window as any).__saved.length)).toBe(aSavesBefore);
      // One copy of the seed text on each side (the deterministic seed).
      expect((await text(a)).match(/Shared start/g)?.length).toBe(1);
      expect((await text(b)).match(/Shared start/g)?.length).toBe(1);

      // A only received B's edit: its change for it is "remote" (nothing of A's to save).
      await expect.poll(async () => (await msgs(a)).filter((m) => m.type === "change").at(-1)?.origin).toBe("remote");
      const bChanges = (await msgs(b)).filter((m) => m.type === "change");
      expect(bChanges.some((m) => m.origin === "local" && m.markdown.includes("and B"))).toBe(true);
      // Each saved its doc through the app.
      await expect.poll(() => a.evaluate(() => (window as any).__saved.length)).toBeGreaterThan(0);

      // B's caret shows in A in B's colour, with B's name.
      await b.click(".ProseMirror");
      await expect(a.locator(".ProseMirror-yjs-cursor").filter({ hasText: "bob" })).toHaveCount(1, { timeout: 5_000 });
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("speaking into a live note: the words land at the caret while a peer types, and one Undo takes back only them", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    try {
      const a = await openEditor(ctxA);
      const b = await openEditor(ctxB);
      const noteId = randomUUID();
      // A peer's caret label is drawn inside the text: leave it out.
      const plain = (p: Page) =>
        p.evaluate(() => {
          const el = document.querySelector(".ProseMirror")!.cloneNode(true) as HTMLElement;
          el.querySelectorAll(".ProseMirror-yjs-cursor").forEach((c) => c.remove());
          return [...el.children].map((c) => c.textContent).join("|");
        });
      await loadCollab(a, noteId, "Agenda\n\nBuy today\n\nEnd", "ann");
      await loadCollab(b, noteId, "Agenda\n\nBuy today\n\nEnd", "bob");

      // B (the phone) puts the caret after "Buy", types, and opens the sheet (which blurs the editor).
      await b.locator(".ProseMirror p").nth(1).click();
      await b.keyboard.press("Home");
      for (let i = 0; i < 3; i++) await b.keyboard.press("ArrowRight");
      await b.keyboard.type(" now");
      await b.evaluate(() => (window as any).__jn.receive({ type: "blur" }));
      // Meanwhile A types above it, and in the same line.
      await a.locator(".ProseMirror p").first().click();
      await a.keyboard.press("End");
      await a.keyboard.type(" for Monday");
      await a.locator(".ProseMirror p").nth(1).click();
      await a.keyboard.press("End");
      await a.keyboard.type(" please");
      await expect.poll(() => plain(b)).toBe("Agenda for Monday|Buy now today please|End");

      await b.evaluate((id) => (window as any).__jn.receive({ type: "insertText", noteId: id, requestId: "s1", text: "milk and eggs" }), noteId);
      await expect.poll(async () => (await msgs(b)).find((m) => m.type === "textInserted")?.ok).toBe(true);
      const spoken = "Agenda for Monday|Buy now milk and eggs today please|End";
      expect(await plain(b)).toBe(spoken);
      await expect.poll(() => plain(a)).toBe(spoken);
      // B's own edit, so B saves it.
      const change = (await msgs(b)).filter((m) => m.type === "change").at(-1);
      expect(change.origin).toBe("local");
      expect(change.markdown).toContain("Buy now milk and eggs today please");

      // A types again, then B undoes: only the spoken words go, and everyone sees it.
      await a.keyboard.type("!");
      await expect.poll(() => plain(b)).toContain("please!");
      await b.evaluate((id) => (window as any).__jn.receive({ type: "command", noteId: id, command: { name: "undo" } }), noteId);
      const undone = "Agenda for Monday|Buy now today please!|End";
      await expect.poll(() => plain(b)).toBe(undone);
      await expect.poll(() => plain(a)).toBe(undone);
      const after = (await msgs(b)).filter((m) => m.type === "change").at(-1);
      expect(after.origin).toBe("local");
      expect(after.markdown).not.toContain("milk");
      await b.evaluate((id) => (window as any).__jn.receive({ type: "command", noteId: id, command: { name: "redo" } }), noteId);
      await expect.poll(() => plain(a)).toBe("Agenda for Monday|Buy now milk and eggs today please!|End");
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("edits made offline merge on reconnect, with nothing lost or doubled", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    try {
      const a = await openEditor(ctxA);
      const b = await openEditor(ctxB);
      const noteId = randomUUID();
      await loadCollab(a, noteId, "Base line", "ann");
      await loadCollab(b, noteId, "Base line", "bob");
      await typeAtEnd(a, " one");
      await expect.poll(() => text(b), { timeout: 5_000 }).toContain("Base line one");

      // B loses its connection (its socket drops) and keeps typing; A types too.
      await ctxB.setOffline(true);
      await typeAtEnd(b, " offlineB");
      await typeAtEnd(a, " onlineA");
      await b.waitForTimeout(1500);

      // Back online: the app sends `wake`; the docs re-exchange their state.
      await ctxB.setOffline(false);
      await b.evaluate(() => (window as any).__jn.receive({ type: "wake" }));
      await a.evaluate(() => (window as any).__jn.receive({ type: "wake" }));
      for (const p of [a, b]) {
        await expect.poll(() => text(p), { timeout: 15_000 }).toContain("offlineB");
        await expect.poll(() => text(p), { timeout: 15_000 }).toContain("onlineA");
        expect((await text(p)).match(/Base line/g)?.length).toBe(1);
      }
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("switching notes right after typing still saves the closing note's doc", async ({ browser }) => {
    const ctx = await browser.newContext();
    try {
      const a = await openEditor(ctx);
      const noteId = randomUUID();
      await loadCollab(a, noteId, "Before switch", "ann");
      await a.waitForTimeout(500);
      const before = await a.evaluate(() => (window as any).__saved.length);
      await typeAtEnd(a, " typed then left");
      // Straight to another note, inside the 1.2 s save debounce.
      await a.evaluate(() => (window as any).__jn.receive({ type: "load", noteId: "other", markdown: "x", contentFormat: "markdown", readOnly: false, placeholder: "", focus: false }));
      await expect.poll(() => a.evaluate((n) => ((window as any).__savedFor ?? []).filter((x: string) => x === n).length, noteId)).toBeGreaterThan(0);
      expect(await a.evaluate(() => (window as any).__saved.length)).toBeGreaterThan(before);
      // The last change for the closing note carried the text too.
      const changes = (await msgs(a)).filter((m) => m.type === "change" && m.noteId === noteId);
      expect(changes.at(-1)?.markdown).toContain("typed then left");
    } finally {
      await ctx.close();
    }
  });

  // 0.5.7: back in the app on a live note, ticks made in the first seconds
  // were undone when it connected. The editor had (re)loaded the note (Android
  // kills a backgrounded WebView; the app reloads it), the shared doc had
  // moved on meanwhile (a peer's edit), and binding dropped every edit made
  // while connecting. Now they're merged into the doc.
  test("edits made while the note connects are merged into a doc that moved on, never dropped", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 839 } });
    try {
      const noteId = randomUUID();
      const opened = "- [ ] one\n- [ ] two\n- [ ] three";
      // A peer adds a line while the phone isn't watching: the doc now holds more than the phone's copy.
      const a = await openEditor(ctxA);
      await loadCollab(a, noteId, opened, "ann");
      await typeAtEnd(a, "\n\nPeer line");
      await expect.poll(() => a.evaluate(() => (window as any).__saved.length), { timeout: 10_000 }).toBeGreaterThan(0);
      await a.waitForTimeout(1500);
      const serverState = await a.evaluate(() => (window as any).__saved.at(-1));
      await ctxA.close();

      // The phone reloads the note from its copy; the doc takes 2 s to load.
      const b = await openEditor(ctxB);
      await b.evaluate((st) => {
        const w = window as any;
        w.__serverState = st;
        const post = w.ReactNativeWebView.postMessage;
        w.ReactNativeWebView.postMessage = (s: string) => {
          const m = JSON.parse(s);
          if (m.type !== "collabLoad") return post(s);
          w.__msgs.push(m);
          setTimeout(() => w.__jn.receive({ type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: true, state: w.__serverState, localStates: [] }), 2000);
        };
      }, serverState);
      await b.evaluate(
        ({ noteId, opened, url, anon }) =>
          (window as any).__jn.receive({
            type: "load", noteId, markdown: opened, contentFormat: "markdown", readOnly: false, placeholder: "", focus: false,
            collab: { roomKey: noteId, user: { name: "bob", color: "#7C6FF0" }, realtime: { url, apiKey: anon, accessToken: null }, editableWhileUnavailable: false },
          }),
        { noteId, opened, url: URL_, anon: ANON },
      );
      // Connecting: tick "two", and type at the end of "three".
      await expect(b.locator("li[data-item-type='task']")).toHaveCount(3);
      const box = (await b.locator("li[data-item-type='task']").nth(1).boundingBox())!;
      await b.touchscreen.tap(box.x + 8, box.y + 14);
      await expect(b.locator("li[data-item-type='task']").nth(1)).toHaveAttribute("data-checked", "true");
      await b.locator("li[data-item-type='task'] p").nth(2).click();
      await b.keyboard.press("End");
      await b.keyboard.type(" and four");
      expect((await msgs(b)).some((m) => m.type === "collabState" && m.state === "ready")).toBe(false);

      await expect.poll(async () => (await msgs(b)).some((m) => m.type === "collabState" && m.state === "ready"), { timeout: 15_000 }).toBe(true);
      await b.waitForTimeout(500);
      // Both: the peer's line and everything done while connecting.
      expect(await text(b)).toContain("Peer line");
      expect(await text(b)).toContain("three and four");
      await expect(b.locator("li[data-item-type='task']").nth(1)).toHaveAttribute("data-checked", "true");
      // …and it's in the doc the app saves (so it reaches everyone).
      await expect.poll(() => b.evaluate(() => (window as any).__saved.length), { timeout: 10_000 }).toBeGreaterThan(0);
      const md = (await msgs(b)).filter((m) => m.type === "change").at(-1)?.markdown ?? "";
      expect(md).toContain("- [x] two");
      expect(md).toContain("Peer line");
    } finally {
      await ctxB.close().catch(() => {});
    }
  });
});
