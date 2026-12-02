// The pure half of presence.ts (tested): the member list and the web's wording.
import { colorForUser } from "@justnoted/core";

export interface PresenceUser {
  userId: string;
  handle: string;
  avatarUrl: string | null;
  color: string;
  lastActive: number;
  self: boolean;
}

/** One member per user, from a presence state (the web's shape). Me first, then by handle. */
export function presenceList(state: Record<string, { handle?: string; avatarUrl?: string | null; lastActive?: number }[]>, myId: string, now: number): PresenceUser[] {
  const out: PresenceUser[] = [];
  for (const id of Object.keys(state)) {
    const meta = state[id]?.[0] ?? {};
    out.push({
      userId: id,
      handle: meta.handle || "someone",
      avatarUrl: meta.avatarUrl ?? null,
      color: colorForUser(id),
      lastActive: typeof meta.lastActive === "number" ? meta.lastActive : now,
      self: id === myId,
    });
  }
  return out.sort((a, b) => (a.self === b.self ? a.handle.localeCompare(b.handle) : a.self ? -1 : 1));
}

/** The web's presence stack wording (presence-stack.tsx): "editing now" for 30 s after activity, then "idle Nm". */
export function activityLabel(lastActive: number, now: number): string {
  const ms = now - lastActive;
  if (ms < 30_000) return "editing now";
  return `idle ${Math.max(1, Math.round(ms / 60_000))}m`;
}

/** Idle members fade rather than vanish (the web's 30 s). */
export function isIdle(lastActive: number, now: number): boolean {
  return now - lastActive >= 30_000;
}


/** The server's answer (GET /api/v1/config): one setting for presence and live editing (an older server only has privatePresence). */
export function privateFromConfig(r: { realtime?: { privatePresence?: boolean; privateCollab?: boolean } }): boolean {
  return !!(r.realtime?.privateCollab ?? r.realtime?.privatePresence);
}
