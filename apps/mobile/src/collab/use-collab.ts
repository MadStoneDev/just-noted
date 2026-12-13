// Live collaboration for the note open in the editor (milestone e).
//
// A note is collaborative exactly when the web says so (active-note-editor's
// probe): its link allows editing, or someone was given edit access. The
// owner's phone asks the server (GET /api/v1/notes/:id/share) when the note
// opens and whenever the share sheet changes it, and remembers the answer so
// the note opens collaboratively offline too. A recipient's note is
// collaborative when they can edit it.
//
// The editor then joins the note's Yjs room on Supabase Realtime (the web's
// `yjs:<noteId>`), with this person's handle and colour on their caret:
// private when the web's is (realtime-config.ts), so only the owner and the
// people the note is shared with get in.

import { colorForUser, type CombinedNote } from "@justnoted/core";
import type { CollabConfig } from "@justnoted/editor-web/bridge";
import { useEffect, useMemo, useState } from "react";
import { env } from "@/lib/env";
import { accountClient } from "@/lib/supabase";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import { CollabHost } from "./collab-host";
import { forget, type CollabTarget, type MetaStore } from "./collab-store";
import { usePrivateRealtime } from "./realtime-config";

export interface EditorCollab {
  config: CollabConfig;
  host: CollabHost;
  target: CollabTarget;
}

// ── Share changes (the share sheet) → re-probe ─────────────────────────────
const shareListeners = new Set<(noteId: string) => void>();
export function sharesChanged(noteId: string): void {
  for (const l of shareListeners) l(noteId);
}
function onSharesChanged(cb: (noteId: string) => void): () => void {
  shareListeners.add(cb);
  return () => shareListeners.delete(cb);
}

/** Is the owner's note collaborative (the web's rule)? */
export function isCollaborative(r: { linkPermission?: string; users?: { role: string }[] }): boolean {
  return r.linkPermission === "edit" || (r.users ?? []).some((u) => u.role === "edit");
}

const collabKey = (noteId: string) => `share:collab:${noteId}`;
const sharedKey = (noteId: string) => `share:any:${noteId}`;

/** Is the owner's note shared at all (people, or a link that's on)? The bar's people icon. */
export function isShared(r: { linkPermission?: string; users?: unknown[] }): boolean {
  return (r.users ?? []).length > 0 || (!!r.linkPermission && r.linkPermission !== "off");
}
const sharedListeners = new Set<(noteId: string) => void>();
const ME_KEY = "me:author";

export interface Me {
  id: string;
  handle: string;
  avatarUrl: string | null;
}

/** This account's handle and avatar (the web's presence and caret label), kept for offline. */
export function useMe(accountId: string | null): Me | null {
  const notes = useNotes();
  const [me, setMe] = useState<Me | null>(() => {
    if (!accountId) return null;
    try {
      const raw = notes.getSpaceMeta(accountId, ME_KEY);
      return raw ? (JSON.parse(raw) as Me) : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!accountId) {
      setMe(null);
      return;
    }
    let live = true;
    void (async () => {
      const { data } = await accountClient(accountId).from("authors").select("username, avatar_url").eq("id", accountId).maybeSingle();
      if (!live || !data) return;
      const next: Me = { id: accountId, handle: (data as { username?: string }).username || "someone", avatarUrl: (data as { avatar_url?: string | null }).avatar_url ?? null };
      setMe(next);
      notes.setSpaceMeta(accountId, ME_KEY, JSON.stringify(next));
    })().catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);
  return me && me.id === accountId ? me : null;
}

/** The account's current access token (Realtime authorisation), following refreshes. */
export function useAccessToken(accountId: string | null): string | null {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (!accountId) {
      setToken(null);
      return;
    }
    const client = accountClient(accountId);
    let live = true;
    void client.auth.getSession().then(({ data }) => live && setToken(data.session?.access_token ?? null));
    const { data } = client.auth.onAuthStateChange((_e, session) => {
      if (live) setToken(session?.access_token ?? null);
    });
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, [accountId]);
  return token;
}

/**
 * The collab setup for the open editor target: the owner's note (`note`), or
 * a note shared with me (`shared`). Null: not collaborative (or a local note,
 * or signed out).
 */
export function useCollabFor(
  note: CombinedNote | null,
  shared: { noteId: string; shortcode: string; canEdit: boolean } | null,
): EditorCollab | null {
  const notes = useNotes();
  const accountId = notes.accountId;
  const me = useMe(accountId);
  const token = useAccessToken(accountId);
  // Private live-editing channels when the web's are (one server setting).
  const priv = usePrivateRealtime(accountId);
  const store = notes.engineFor("supabase")?.store as MetaStore | undefined;
  const ownNoteId = !shared && note?.source === "supabase" ? note.id : null;
  const [ownCollab, setOwnCollab] = useState<{ noteId: string; on: boolean } | null>(null);

  // The owner's note: remembered answer first, then the server's.
  useEffect(() => {
    if (!ownNoteId || !accountId || !store) {
      setOwnCollab(null);
      return;
    }
    setOwnCollab({ noteId: ownNoteId, on: store.getMeta(collabKey(ownNoteId)) === "1" });
    let live = true;
    const probe = async () => {
      const r = await accountApi(accountId).sharing.get(ownNoteId);
      if (!live || !r.ok) return;
      const on = isCollaborative(r);
      store.setMeta(collabKey(ownNoteId), on ? "1" : "0");
      const any = isShared(r);
      if ((store.getMeta(sharedKey(ownNoteId)) === "1") !== any) {
        store.setMeta(sharedKey(ownNoteId), any ? "1" : "0");
        for (const l of sharedListeners) l(ownNoteId);
      }
      // No longer collaborative: its doc goes on the server too (collab-lifecycle).
      if (!on) forget(store, ownNoteId);
      setOwnCollab({ noteId: ownNoteId, on });
    };
    void probe().catch(() => {});
    const off = onSharesChanged((id) => {
      if (id === ownNoteId) void probe().catch(() => {});
    });
    return () => {
      live = false;
      off();
    };
  }, [ownNoteId, accountId, store, notes.online]);

  const host = useMemo(() => {
    if (!accountId || !store) return null;
    const api = accountApi(accountId);
    return new CollabHost(store, { load: (t) => api.collab.load(t), save: (t, s) => api.collab.save(t, s) });
  }, [accountId, store]);

  const roomKey = shared ? (shared.canEdit ? shared.noteId : null) : ownCollab?.on && ownCollab.noteId === ownNoteId ? ownNoteId : null;
  const target: CollabTarget | null = shared ? { shortcode: shared.shortcode } : ownNoteId ? { noteId: ownNoteId } : null;
  const userId = accountId;

  return useMemo(() => {
    if (!roomKey || !host || !target || !userId) return null;
    return {
      host,
      target,
      config: {
        roomKey,
        user: { name: me?.handle ?? "Someone", color: colorForUser(userId) },
        realtime: { url: env.supabaseUrl, apiKey: env.supabaseAnonKey, accessToken: token, private: priv },
        // The owner keeps editing while the doc can't load (its saves are
        // conflict-checked); a recipient is locked, as on the web.
        editableWhileUnavailable: !shared,
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey, host, userId, me?.handle, token, shared?.shortcode, priv]);
}

/**
 * My account note is shared with someone (or by a link): remembered, so it
 * shows offline too; useCollabFor's probe keeps it current.
 */
export function useOwnNoteShared(note: CombinedNote | null): boolean {
  const notes = useNotes();
  const store = notes.engineFor("supabase")?.store as MetaStore | undefined;
  const id = note?.source === "supabase" ? note.id : null;
  const read = () => !!(id && store && store.getMeta(sharedKey(id)) === "1");
  const [shared, setShared] = useState(read);
  useEffect(() => {
    setShared(read());
    if (!id) return;
    const l = (changed: string) => changed === id && setShared(read());
    sharedListeners.add(l);
    return () => void sharedListeners.delete(l);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, store]);
  return shared;
}
