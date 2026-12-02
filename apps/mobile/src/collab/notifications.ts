// The in-app notifications inbox (milestone e): the web's (notifications
// table, mine under RLS; rendered by core's renderNotification, the web's own
// wording). Push notifications are v1.1 (PLAN.md Q6).
import { renderNotification, type NotificationRow, type NotificationView } from "@justnoted/core";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { accountClient } from "@/lib/supabase";

const COLUMNS = "id, type, actor_id, note_id, data, read_at, created_at";

export async function fetchNotifications(accountId: string, limit = 50): Promise<NotificationView[] | null> {
  const { data, error } = await accountClient(accountId)
    .from("notifications")
    .select(COLUMNS)
    .eq("user_id", accountId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return null;
  return ((data as NotificationRow[]) ?? []).map(renderNotification);
}

export async function markRead(accountId: string, id: string | null): Promise<void> {
  let q = accountClient(accountId).from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", accountId).is("read_at", null);
  if (id) q = q.eq("id", id);
  await q;
}

/** Unread count for the rail's dot: on launch, coming back, and every minute in the foreground. */
export function useUnreadNotifications(accountId: string | null): { count: number; refresh: () => void } {
  const [count, setCount] = useState(0);
  const refresh = useCallback(() => {
    if (!accountId) {
      setCount(0);
      return;
    }
    void accountClient(accountId)
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", accountId)
      .is("read_at", null)
      .then(({ count: c, error }) => {
        if (!error) setCount(c ?? 0);
      });
  }, [accountId]);
  useEffect(() => {
    refresh();
    const t = setInterval(() => AppState.currentState === "active" && refresh(), 60_000);
    const sub = AppState.addEventListener("change", (s) => s === "active" && refresh());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [refresh]);
  return { count, refresh };
}

// The inbox and the rail share one count: marking read in the inbox clears the dot.
const listeners = new Set<() => void>();
export function notificationsChanged(): void {
  for (const l of listeners) l();
}
export function onNotificationsChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
