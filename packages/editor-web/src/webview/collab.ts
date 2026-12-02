// Live collaboration in the app's WebView editor (milestone e): the same Yjs
// document, transport and bind sequence as the website's editor
// (src/components/editor/milkdown-editor.tsx, the collab effect), so a phone
// and a browser in one note merge their edits live and see each other's
// carets.
//
// The website loads and saves the doc with its own server calls; here the app
// does (bridge `collabLoad` / `collabSave`), because the app holds the access
// token, knows whether it's online, and keeps the doc in SQLite so a note can
// be edited offline and merged on reconnect.
//
// Bind sequence (as the web, docs/diagnostics/shared-note-overwrite):
//  1. Load. Failed → never bind or persist; retry with backoff, editable
//     meanwhile only when the host says so (the owner: its unbound saves are
//     conflict-checked). A recipient stays locked.
//  2. No doc yet → seed deterministically (seedCollabDoc): at once when alone
//     in the room, after a peer's state had its chance to arrive otherwise.
//  3. Local edits made meanwhile → written into the doc as a diff when the doc
//     still holds the text they were made from.
//  4. Connect: the editor renders the doc.

import { editorViewCtx, parserCtx, serializerCtx, type Editor } from "@milkdown/core";
import { collabServiceCtx } from "@milkdown/plugin-collab";
import type { Node as ProseNode } from "@milkdown/prose/model";
import { RealtimeClient } from "@supabase/realtime-js";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import type { CollabConfig } from "../bridge";
import { collabDocIsBlank, COLLAB_FRAGMENT } from "../collab-doc";
import { seedCollabDoc } from "../collab-seed";
import { YjsRealtimeProvider, type RealtimeLike } from "../yjs-provider";

export type CollabLoadAnswer = { ok: true; state: string | null; localStates: string[] } | { ok: false };

export interface CollabHost {
  load(): Promise<CollabLoadAnswer>;
  /** Persist the doc's full state; resolves with the server's merged state (or null: offline, kept for later). */
  save(state: string): Promise<string | null>;
  onState(state: "connecting" | "ready" | "unavailable"): void;
  setLocked(locked: boolean): void;
  /** The doc held text the note's content didn't: the host saves the editor's text (a reprojection). */
  reproject(): void;
  /** Peers' edits (or the server's merge) changed the text, and things went quiet: report it, not as an edit. */
  remoteSettled(): void;
}

export function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
export function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** One Realtime socket for the WebView's lifetime (it outlives note switches). */
let realtime: RealtimeClient | null = null;
let realtimeKey = "";
export function realtimeFor(cfg: CollabConfig["realtime"]): RealtimeClient {
  const key = `${cfg.url}|${cfg.apiKey}`;
  if (!realtime || realtimeKey !== key) {
    try {
      realtime?.disconnect();
    } catch {}
    realtime = new RealtimeClient(`${cfg.url.replace(/\/$/, "")}/realtime/v1`, { params: { apikey: cfg.apiKey } });
    realtimeKey = key;
  }
  if (cfg.accessToken) void Promise.resolve(realtime.setAuth(cfg.accessToken)).catch(() => {});
  return realtime;
}
export function setRealtimeToken(token: string | null): void {
  if (realtime && token) void Promise.resolve(realtime.setAuth(token)).catch(() => {});
}

export class CollabBinding {
  private cancelled = false;
  private ready = false;
  private doc: Y.Doc | null = null;
  private provider: YjsRealtimeProvider | null = null;
  private service: { bindDoc(d: Y.Doc): { setAwareness(a: Awareness): void }; connect(): void; disconnect(): void } | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = 2000;
  private pendingPersist = false;
  private persistHandler: ((u: Uint8Array, origin: unknown) => void) | null = null;
  private remoteTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly cfg: CollabConfig,
    /** The Markdown the editor was loaded with (stored content → editor Markdown). */
    private readonly initialMarkdown: string,
    private readonly host: CollabHost,
  ) {
    host.onState("connecting");
    void this.bind();
  }

  get isReady(): boolean {
    return this.ready;
  }

  /** Back online / back in the foreground: save now (merging what peers did), or retry the load. */
  wake(): void {
    if (this.cancelled) return;
    if (this.ready) {
      this.provider?.resync();
      this.persistNow();
      return;
    }
    if (!this.retryTimer) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    void this.bind();
  }

  /** The doc's full state for a save, or null (not ready, or blank for a note with text). */
  state(): string | null {
    const d = this.doc;
    if (!d || !this.ready) return null;
    if (collabDocIsBlank(d) && this.initialMarkdown.trim()) return null;
    return b64(Y.encodeStateAsUpdate(d));
  }

  persistNow(): void {
    const d = this.doc;
    if (!d || !this.ready) return;
    this.pendingPersist = false;
    // Never persist a BLANK doc for a note that has text.
    try {
      if (collabDocIsBlank(d) && this.initialMarkdown.trim()) return;
    } catch {}
    let st: string;
    try {
      st = b64(Y.encodeStateAsUpdate(d));
    } catch {
      return;
    }
    void this.host
      .save(st)
      .then((merged) => {
        if (merged && !this.cancelled && this.doc === d) Y.applyUpdate(d, unb64(merged), "server");
      })
      .catch(() => {});
  }

  destroy(): void {
    if (this.cancelled) return;
    // Flush the final state (only if it was ever ready).
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.persistNow();
    } else if (this.pendingPersist) this.persistNow();
    this.cancelled = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    if (this.doc && this.persistHandler) this.doc.off("update", this.persistHandler);
    try {
      this.service?.disconnect();
    } catch {}
    this.provider?.destroy();
    this.doc?.destroy();
    this.ready = false;
  }

  private async bind(): Promise<void> {
    if (this.cancelled) return;
    const editor = this.editor;
    if (!this.doc) {
      const doc = new Y.Doc();
      this.doc = doc;
      const awareness = new Awareness(doc);
      awareness.setLocalStateField("user", { name: this.cfg.user.name, color: this.cfg.user.color });
      const client = realtimeFor(this.cfg.realtime) as unknown as RealtimeLike;
      this.provider = new YjsRealtimeProvider(this.cfg.roomKey, doc, awareness, client);
      editor.action((ctx) => {
        this.service = ctx.get(collabServiceCtx) as unknown as CollabBinding["service"];
        this.service!.bindDoc(doc).setAwareness(awareness); // connected only once ready
      });
      this.persistHandler = (_u, origin) => {
        if (origin === "load" || origin === "local-queued") return;
        if (!this.ready) {
          this.pendingPersist = true;
          return;
        }
        if (origin === this.provider || origin === "server") {
          if (this.remoteTimer) clearTimeout(this.remoteTimer);
          this.remoteTimer = setTimeout(() => {
            this.remoteTimer = null;
            if (!this.cancelled) this.host.remoteSettled();
          }, 1500);
          // A peer's update is the peer's to save (the server's needs no saving
          // back): a device that only watches sends nothing
          // (docs/tickets/shared-note-watcher-resaves-remote-edits.md).
          return;
        }
        {
          if (this.saveTimer) clearTimeout(this.saveTimer);
          this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            this.persistNow();
          }, 1200);
        }
      };
      doc.on("update", this.persistHandler);
    }
    const doc = this.doc;

    // 1. Load the canonical doc (and this device's own unsynced doc states).
    let res: CollabLoadAnswer;
    try {
      res = await this.host.load();
    } catch {
      res = { ok: false };
    }
    if (this.cancelled) return;
    if (!res.ok) {
      this.host.onState("unavailable");
      if (!this.cfg.editableWhileUnavailable) this.host.setLocked(true);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.bind();
      }, this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 30_000);
      return;
    }
    if (res.state) {
      try {
        Y.applyUpdate(doc, unb64(res.state), "load");
      } catch {}
    }
    let hadLocal = false;
    for (const s of res.localStates) {
      try {
        Y.applyUpdate(doc, unb64(s), "local-queued");
        hadLocal = true;
      } catch {}
    }

    // 2. No doc yet: seed from the text everyone has (the note's content).
    const base = this.initialMarkdown;
    if (collabDocIsBlank(doc) && base.trim()) {
      const others = await this.provider!.othersOnJoin(1500);
      if (this.cancelled) return;
      if (others !== 0 && collabDocIsBlank(doc)) {
        await waitFor(() => this.cancelled || !collabDocIsBlank(doc), 1500);
        if (this.cancelled) return;
        if (collabDocIsBlank(doc)) {
          const again = await this.host.load().catch((): CollabLoadAnswer => ({ ok: false }));
          if (this.cancelled) return;
          if (again.ok && again.state) {
            try {
              Y.applyUpdate(doc, unb64(again.state), "load");
            } catch {}
          }
        }
      }
      if (collabDocIsBlank(doc)) {
        editor.action((ctx) => {
          const node = ctx.get(parserCtx)(base);
          if (node && typeof node !== "string") seedCollabDoc(doc, node as ProseNode, this.cfg.roomKey, base);
        });
      }
    }
    if (this.cancelled) return;

    // 3 + 4. Carry local edits over, then bind the editor to the doc, in one step.
    let docMovedOn = false;
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const parse = ctx.get(parserCtx);
      const serialize = ctx.get(serializerCtx);
      const schema = view.state.schema;
      const norm = (md: string) => md.replace(/ /g, " ").replace(/\s+$/, "");
      const md = (node: ProseNode | null) => (node ? norm(serialize(node)) : "");
      const fragment = doc.getXmlFragment(COLLAB_FRAGMENT);
      const localNode = view.state.doc as ProseNode;
      const localMd = md(localNode);
      const baseNode = base ? parse(base) : null;
      const baseMd = baseNode && typeof baseNode !== "string" ? md(baseNode as ProseNode) : "";
      const docMd = md(yXmlFragmentToProseMirrorRootNode(fragment, schema) as ProseNode);
      docMovedOn = docMd !== baseMd;
      if (localMd !== docMd && localMd !== baseMd && docMd === baseMd) {
        doc.transact(() => {
          updateYFragment(doc, fragment, localNode, { mapping: new Map(), isOMark: new Map() } as never);
        }, "local");
      }
      const hadFocus = view.hasFocus();
      this.service!.connect();
      if (hadFocus && !view.hasFocus()) view.focus();
    });
    this.ready = true;
    this.host.setLocked(false);
    // Offline edits from an earlier session, merged in above: save them now.
    if (this.pendingPersist || hadLocal) this.persistNow();
    this.host.onState("ready");
    if (docMovedOn) setTimeout(() => !this.cancelled && this.host.reproject(), 300);
  }
}

function waitFor(cond: () => boolean, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => (cond() || Date.now() - t0 >= ms ? resolve() : setTimeout(tick, 50));
    tick();
  });
}
