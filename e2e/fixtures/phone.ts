import { chromium, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { anonKey, supabaseUrl } from "./admin";
import { mintSession, type SeededAccount } from "./auth";

// "The phone": the app's WebView editor bundle (packages/editor-web/dist, what
// the app embeds) in its own browser, with the app's side of the bridge played
// here as apps/mobile/src/collab/collab-host.ts plays it: the Yjs doc loaded
// and saved through /api/v1/collab with the phone account's bearer token, and
// its own edits saved with PATCH /api/v1/shared/:shortcode.
//
// E2E_PRIVATE_REALTIME=1: the phone joins private channels, as the app does
// when the server's NEXT_PUBLIC_PRIVATE_REALTIME is on (run against a web
// build made with that flag).
export const PRIVATE_REALTIME = process.env.E2E_PRIVATE_REALTIME === "1";

export const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3050";
export const EDITOR_HTML = path.join(__dirname, "../../packages/editor-web/dist/editor.html");
export const editorIn = (page: Page) => page.locator(".ProseMirror").first();

export async function api(token: string, method: string, p: string, body?: unknown) {
  const res = await fetch(`${BASE_URL}/api/v1${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: any = {};
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json };
}

export interface Phone {
  page: Page;
  /** Like airplane mode for the app's calls (the WebView's own socket is cut separately). */
  setOffline(off: boolean): Promise<void>;
  saves: { content: string; status: number }[];
  text(): Promise<string>;
  /** Send the editor a request and wait for its answer (captureAnchor → anchor, showAnchor → anchorShown). */
  ask(msg: Record<string, unknown>): Promise<any>;
  /** Titles the editor reported from the room (someone else renamed the note), in order. */
  titles: string[];
  /** The app's title field changed (bridge `title`). */
  rename(title: string): Promise<void>;
  close(): Promise<void>;
}

/** The app's editor, signed in as `acc`, opening the note shared with it by `shortcode`. */
export async function openPhone(acc: SeededAccount, noteId: string, shortcode: string, body: string): Promise<Phone> {
  const session = await mintSession(acc);
  const token = session.accessToken;
  // Its own browser: the page is served by a route, which Chromium's
  // local-network checks treat as a public origin and stop from reaching the
  // loopback Supabase. (The app's WebView talks to the public production host.)
  const browser = await chromium.launch({
    args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"],
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  if (process.env.E2E_PHONE_DEBUG) page.on("console", (m) => console.log("[phone]", m.text().slice(0, 300)));
  let offline = false;
  const saves: { content: string; status: number }[] = [];
  const titles: string[] = [];
  const reply = (msg: unknown) => page.evaluate((m) => (window as any).__jn.receive(m), msg).catch(() => {});
  const waiters = new Map<string, (m: any) => void>();
  let seq = 0;

  await page.exposeFunction("__appHost", async (raw: string) => {
    const m = JSON.parse(raw);
    if (m.requestId && waiters.has(m.requestId) && (m.type === "anchor" || m.type === "anchorShown")) {
      waiters.get(m.requestId)!(m);
      waiters.delete(m.requestId);
      return;
    }
    if (m.type === "title") {
      titles.push(m.title);
    } else if (m.type === "collabLoad") {
      if (offline) return void reply({ type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: false, state: null, localStates: [] });
      const r = await api(token, "GET", `/collab?shortcode=${shortcode}`);
      await reply({ type: "collabLoaded", noteId: m.noteId, requestId: m.requestId, ok: r.status === 200, state: r.json.state ?? null, localStates: [] });
    } else if (m.type === "collabSave") {
      if (offline) return void reply({ type: "collabSaved", noteId: m.noteId, requestId: m.requestId, state: null });
      const r = await api(token, "POST", "/collab", { shortcode, state: m.state });
      await reply({ type: "collabSaved", noteId: m.noteId, requestId: m.requestId, state: r.json.state ?? null });
    } else if (m.type === "change" && m.origin !== "remote" && !offline) {
      // As the app (0.5.3+): no title, so a body save never touches the note's title.
      const r = await api(token, "PATCH", `/shared/${shortcode}`, { content: m.markdown });
      saves.push({ content: m.markdown, status: r.status });
    }
  });
  await page.addInitScript(() => {
    (window as any).ReactNativeWebView = { postMessage: (s: string) => (window as any).__appHost(s) };
  });
  const html = readFileSync(EDITOR_HTML, "utf8");
  await page.route(`${BASE_URL}/__phone-editor`, (r) => r.fulfill({ contentType: "text/html", body: html }));
  await page.goto(`${BASE_URL}/__phone-editor`);
  await expect.poll(() => page.evaluate(() => !!(window as any).__jn)).toBe(true);
  await page.evaluate(
    (a) =>
      (window as any).__jn.receive({
        type: "load",
        noteId: a.noteId,
        markdown: a.body,
        contentFormat: "markdown",
        readOnly: false,
        placeholder: "",
        focus: false,
        collab: {
          roomKey: a.noteId,
          user: { name: a.handle, color: "#7C6FF0" },
          realtime: { url: a.url, apiKey: a.anon, accessToken: a.token, private: a.priv },
          editableWhileUnavailable: false,
        },
      }),
    { noteId, body, handle: acc.handle, url: supabaseUrl(), anon: anonKey(), token, priv: PRIVATE_REALTIME },
  );
  return {
    page,
    saves,
    titles,
    rename: (title: string) => reply({ type: "title", noteId, title }),
    async setOffline(off: boolean) {
      offline = off;
      await context.setOffline(off);
      if (!off) await reply({ type: "wake" });
    },
    text: () => editorIn(page).innerText(),
    ask: (msg) =>
      new Promise((resolve) => {
        const requestId = `t${++seq}`;
        waiters.set(requestId, resolve);
        void reply({ ...msg, requestId });
      }),
    close: async () => {
      await context.close();
      await browser.close();
    },
  };
}

