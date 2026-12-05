// Syncs a Yjs document + awareness over a Supabase Realtime broadcast channel
// (design surface 05: collaborative editing). Shared by the website
// (src/lib/yjs-supabase-provider.ts injects its Supabase client) and the
// app's WebView editor (which injects a bare RealtimeClient), so a phone and
// a browser in the same note exchange exactly the same messages.
import * as Y from "yjs";
import {
  Awareness,
  encodeAwarenessUpdate,
  applyAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import type { RealtimeChannel } from "@supabase/realtime-js";
import { parseTitleState, type TitleSync } from "./title-sync";

/**
 * How to join the note's channel. `private`: join `yjs:<noteId>` as a private
 * channel (Realtime RLS decides who gets in: migration 20261203000001; the
 * owner and share recipients listen, editors send). Both clients take it from
 * the same server setting (NEXT_PUBLIC_PRIVATE_REALTIME, GET /api/v1/config),
 * so a phone and a browser always meet in the same channel. `beforeJoin`: runs
 * before the join (e.g. putting the user's access token on the socket, which
 * a private join needs).
 */
export interface YjsJoinOptions {
  private?: boolean;
  beforeJoin?: () => Promise<unknown>;
}

/** What the provider needs from a Supabase client or a RealtimeClient. */
export interface RealtimeLike {
  channel(name: string, opts?: { config?: Record<string, unknown> }): RealtimeChannel;
  removeChannel(channel: RealtimeChannel): unknown;
}

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

/**
 * No websocket server needed: doc updates and awareness are exchanged as
 * broadcast messages, and a sync-request on join pulls the current state from
 * peers. CRDT merge means edits never conflict; persistence back to Postgres
 * is handled by the editor.
 */
export class YjsRealtimeProvider {
  private doc: Y.Doc;
  private awareness: Awareness;
  private channel: RealtimeChannel;
  private supabase: RealtimeLike;
  private docHandler: (update: Uint8Array, origin: unknown) => void;
  private awarenessHandler: (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => void;
  private beforeUnload: () => void;
  private onRevive: () => void;
  // Who else is in the room when we join (Realtime presence on this channel):
  // resolved by the first presence sync. Lets the editor seed a doc-less note
  // at once when it is alone, and wait for a peer's state when it isn't.
  private presenceKey: string;
  private othersResolve: ((n: number) => void) | null = null;
  private othersPromise: Promise<number>;

  private destroyed = false;
  /** The note's title, kept in step with the room (title-sync.ts). */
  private titleSync: TitleSync | null = null;

  constructor(roomKey: string, doc: Y.Doc, awareness: Awareness, client: RealtimeLike, join: YjsJoinOptions = {}) {
    this.supabase = client;
    this.doc = doc;
    this.awareness = awareness;
    this.presenceKey = `${doc.clientID}`;
    this.othersPromise = new Promise((r) => (this.othersResolve = r));
    this.channel = this.supabase.channel(`yjs:${roomKey}`, {
      config: { broadcast: { self: false }, presence: { key: this.presenceKey }, private: !!join.private },
    });

    // Local doc changes → broadcast. Skip updates we applied from a peer
    // (origin === this) to avoid an echo loop.
    this.docHandler = (update, origin) => {
      if (origin === this) return;
      this.channel.send({ type: "broadcast", event: "yjs-update", payload: { u: toB64(update) } });
    };
    doc.on("update", this.docHandler);

    this.awarenessHandler = ({ added, updated, removed }, origin) => {
      if (origin === this) return;
      const changed = [...added, ...updated, ...removed];
      const u = encodeAwarenessUpdate(awareness, changed);
      this.channel.send({ type: "broadcast", event: "awareness", payload: { u: toB64(u) } });
    };
    awareness.on("update", this.awarenessHandler);

    this.channel
      .on("broadcast", { event: "yjs-update" }, ({ payload }: { payload: { u: string } }) => {
        Y.applyUpdate(doc, fromB64(payload.u), this);
      })
      .on("broadcast", { event: "awareness" }, ({ payload }: { payload: { u: string } }) => {
        applyAwarenessUpdate(awareness, fromB64(payload.u), this);
      })
      .on("broadcast", { event: "title" }, ({ payload }: { payload: unknown }) => {
        const s = parseTitleState(payload);
        if (s) this.titleSync?.receive(s);
      })
      .on("broadcast", { event: "sync-request" }, () => {
        // A peer (re)joined — send them our full doc + awareness state.
        this.pushState();
      })
      .on("presence", { event: "sync" }, () => {
        if (!this.othersResolve) return;
        const others = Object.keys(this.channel.presenceState()).filter((k) => k !== this.presenceKey).length;
        this.othersResolve(others);
        this.othersResolve = null;
      });
    const subscribe = () => {
      if (this.destroyed) return;
      this.channel.subscribe((status: string) => {
        if (status === "SUBSCRIBED") {
          this.onSubscribed?.();
          this.syncState();
          void this.channel.track({ at: Date.now() }).catch(() => {});
        }
      });
    };
    if (join.beforeJoin) void join.beforeJoin().catch(() => {}).then(subscribe);
    else subscribe();

    // Broadcast (broadcast!) has no replay: a backgrounded/throttled tab misses
    // updates while it's asleep. On revival, re-exchange full state so the CRDT
    // merges both sides — otherwise a stale tab can save over newer content.
    this.onRevive = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      this.syncState();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onRevive);
    if (typeof window !== "undefined") {
      window.addEventListener("focus", this.onRevive);
      window.addEventListener("online", this.onRevive);
    }

    // Best-effort: tell peers we're gone so our caret disappears promptly.
    this.beforeUnload = () => {
      removeAwarenessStates(this.awareness, [this.doc.clientID], "unload");
    };
    if (typeof window !== "undefined") window.addEventListener("beforeunload", this.beforeUnload);
  }

  /**
   * How many OTHER clients were in the room when we joined, from the first
   * presence sync; null if that didn't arrive within `timeoutMs` (realtime slow
   * or down — the caller then can't assume it is alone).
   */
  othersOnJoin(timeoutMs: number): Promise<number | null> {
    return Promise.race([
      this.othersPromise,
      new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
    ]);
  }

  /** Keep this note's title in step with the room: renames go out, peers' come in. */
  attachTitle(sync: TitleSync): void {
    this.titleSync?.detach();
    this.titleSync = sync;
    sync.attach(this.doc.clientID, (s) => {
      if (!this.destroyed) this.channel.send({ type: "broadcast", event: "title", payload: s });
    });
  }

  /** Called on every (re)join: the host can resync anything it holds (the app's WebView). */
  onSubscribed: (() => void) | null = null;

  /** Re-exchange full state with peers now (the app came back to the foreground, or back online). */
  resync(): void {
    this.syncState();
  }

  /** Broadcast our full doc + awareness state so peers can merge it. */
  private pushState() {
    this.channel.send({
      type: "broadcast",
      event: "yjs-update",
      payload: { u: toB64(Y.encodeStateAsUpdate(this.doc)) },
    });
    // A rename made this session (a late joiner opened with the saved title).
    const title = this.titleSync?.shareable;
    if (title) this.channel.send({ type: "broadcast", event: "title", payload: title });
    const ids = Array.from(this.awareness.getStates().keys());
    if (ids.length) {
      this.channel.send({
        type: "broadcast",
        event: "awareness",
        payload: { u: toB64(encodeAwarenessUpdate(this.awareness, ids)) },
      });
    }
  }

  /**
   * Bidirectional resync: push our state (so peers merge our offline edits) and
   * request theirs (so we merge what we missed). CRDT-safe and idempotent.
   */
  private syncState() {
    this.pushState();
    this.channel.send({ type: "broadcast", event: "sync-request", payload: {} });
  }

  destroy() {
    this.destroyed = true;
    this.titleSync?.detach();
    this.titleSync = null;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onRevive);
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", this.onRevive);
      window.removeEventListener("online", this.onRevive);
      window.removeEventListener("beforeunload", this.beforeUnload);
    }
    this.doc.off("update", this.docHandler);
    this.awareness.off("update", this.awarenessHandler);
    removeAwarenessStates(this.awareness, [this.doc.clientID], "destroy");
    this.supabase.removeChannel(this.channel);
  }
}
