// Who's in the note (milestone e): the web's presence channel
// (src/hooks/use-presence.ts), joined the same way, so the phone shows the
// web's people and the web shows the phone's. Each member is keyed by user id
// and tracks {handle, avatarUrl, lastActive}; a heartbeat every 15 s keeps
// "editing now" vs "idle" right. Private when the server's presence channels
// are (GET /api/v1/config, NEXT_PUBLIC_PRIVATE_REALTIME on the web).

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { accountClient } from "@/lib/supabase";
import { accountApi } from "@/sync/api";
import type { Me } from "./use-collab";

export { activityLabel, isIdle, presenceList, type PresenceUser } from "./presence-rules";
import { presenceList, type PresenceUser } from "./presence-rules";

let privateCache: boolean | null = null;
async function privatePresence(accountId: string): Promise<boolean> {
  if (privateCache !== null) return privateCache;
  const r = await accountApi(accountId).config();
  if (r.ok) privateCache = !!r.realtime?.privatePresence;
  return privateCache ?? false;
}

export function usePresence(noteId: string | null, accountId: string | null, me: Me | null, lastInput: () => number): PresenceUser[] {
  const [users, setUsers] = useState<PresenceUser[]>([]);
  const lastInputRef = useRef(lastInput);
  lastInputRef.current = lastInput;
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setForeground(s === "active"));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    setUsers([]);
    if (!noteId || !accountId || !me || !foreground) return;
    const supabase = accountClient(accountId);
    let channel: RealtimeChannel | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;
    const joinedAt = Date.now();
    const active = () => Math.max(joinedAt, lastInputRef.current());

    void (async () => {
      const priv = await privatePresence(accountId).catch(() => false);
      if (cancelled) return;
      if (priv) {
        const { data } = await supabase.auth.getSession();
        await supabase.realtime.setAuth(data.session?.access_token ?? null);
        if (cancelled) return;
      }
      channel = supabase.channel(`presence:${noteId}`, { config: { presence: { key: accountId }, private: priv } });
      const sync = () => {
        if (channel) setUsers(presenceList(channel.presenceState() as never, accountId, Date.now()));
      };
      channel
        .on("presence", { event: "sync" }, sync)
        .on("presence", { event: "join" }, sync)
        .on("presence", { event: "leave" }, sync)
        .subscribe((status) => {
          if (status === "SUBSCRIBED" && channel) void channel.track({ handle: me.handle, avatarUrl: me.avatarUrl, lastActive: active() });
        });
      heartbeat = setInterval(() => {
        void channel?.track({ handle: me.handle, avatarUrl: me.avatarUrl, lastActive: active() });
      }, 15_000);
    })();

    return () => {
      cancelled = true;
      if (heartbeat) clearInterval(heartbeat);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [noteId, accountId, me?.handle, me?.avatarUrl, foreground]); // eslint-disable-line react-hooks/exhaustive-deps

  return users;
}
