// What the top of a note says (the header the editor page draws above the
// text, bridge.ts NoteHeader), and the bar's sync dot and people icon.
// Pure, so it's tested.
//
//  - Sync dot: green synced, grey waiting (saving, offline, waiting for the
//    server), amber a problem (not saved after retries, refused). Account
//    notes only; a local note has no dot.
//  - A note shared with me has no sync of its own: when it's live (I can
//    edit), its dot says how the live connection is; view-only has none.
//  - People icon: shared notes only (mine shared with someone, or shared
//    with me); accent when I can edit, grey when view-only.
import { formatWhen } from "@justnoted/core";
import type { NoteHeader } from "@justnoted/editor-web/bridge";
import type { NoteSyncView } from "../sync/sync-status";

export type DotTone = "green" | "grey" | "amber";

export function syncDotTone(view: NoteSyncView): DotTone {
  if (view.icon === "synced") return "green";
  return view.tone === "amber" ? "amber" : "grey";
}

export type CollabState = "off" | "connecting" | "ready" | "unavailable";

/** A live note's dot: its connection, in the sync dot's colours. */
export function liveDot(state: CollabState, online: boolean): { tone: DotTone; label: string; title: string; body: string } | null {
  if (state === "off") return null;
  if (!online) {
    return { tone: "grey", label: "Offline", title: "You're offline", body: "Your edits are kept on this phone and merge when you're back online." };
  }
  if (state === "ready") return { tone: "green", label: "Live", title: "Live", body: "You're connected: edits from everyone in this note show as they're made." };
  if (state === "connecting") return { tone: "grey", label: "Connecting…", title: "Connecting…", body: "Joining the shared note. Your edits are kept and merge once it's connected." };
  return { tone: "amber", label: "Can't reach the shared note", title: "Can't reach the shared note", body: "The shared note can't be loaded right now. It keeps retrying." };
}

/** A time as ms: a number, or the server's ISO text (microseconds trimmed to ms, which Hermes needs). Null: unknown. */
export function toMs(at: number | string | null | undefined): number | null {
  if (at === null || at === undefined || at === "") return null;
  const t = typeof at === "number" ? at : Date.parse(at.replace(/(\.\d{3})\d+/, "$1").replace(" ", "T"));
  return Number.isFinite(t) && t > 0 ? t : null;
}

const edited = (at: number | string | null | undefined, now: number) => {
  const t = toMs(at);
  if (t === null) return "";
  // Edited after the clock last ticked (a moment ago): just now, never a date.
  return `edited ${formatWhen(t, { now: Math.max(now, t) })}`;
};
const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");

/** My own note (account or local). */
export function ownNoteHeader(input: {
  noteId: string;
  title: string;
  updatedAt: number;
  sync: NoteSyncView | null;
  /** "Shared for editing · Live" (my note while it's collaborative), or null. */
  bannerLine: string | null;
  now: number;
}): NoteHeader {
  const { sync } = input;
  return {
    noteId: input.noteId,
    title: input.title,
    editable: true,
    placeholder: "Untitled",
    banner: input.bannerLine ? [input.bannerLine] : [],
    status: {
      text: join(sync ? sync.label : "On this phone", edited(input.updatedAt, input.now)),
      dot: sync ? syncDotTone(sync) : null,
      dotLabel: sync ? `${sync.label}. Sync status` : "",
    },
  };
}

/** A note shared with me. */
export function sharedNoteHeader(input: {
  noteId: string;
  title: string;
  updatedAt: string | null | undefined;
  banner: string[];
  live: ReturnType<typeof liveDot>;
  now: number;
}): NoteHeader {
  const { live } = input;
  return {
    noteId: input.noteId,
    title: input.title,
    editable: false,
    placeholder: "Untitled",
    banner: input.banner,
    status: {
      text: join(live ? live.label : "", edited(input.updatedAt, input.now)),
      dot: live ? live.tone : null,
      dotLabel: live ? `${live.label}. Sync status` : "",
    },
  };
}

/** The bar's people icon (null: not shared, no icon). */
export function peopleIcon(shared: { mine: boolean; canEdit: boolean } | null): { tone: "accent" | "grey"; label: string } | null {
  if (!shared) return null;
  if (shared.mine) return { tone: "accent", label: "Shared note. Share details" };
  return shared.canEdit ? { tone: "accent", label: "Shared with you, can edit. Share details" } : { tone: "grey", label: "Shared with you, view only. Share details" };
}
