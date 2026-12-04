// Notebook covers and word goals, shared by the web (src/lib/notebook-covers.ts,
// the cover picker) and the app (its cover picker and cards). A cover is the
// legacy pair the web writes: coverType "color" | "gradient" | "photo" |
// "custom" with coverValue a hex, a CSS linear-gradient, a site path
// (/covers/x.jpg) or an uploaded image's URL. Pure, so tested.
import type { CoverType } from "./notebook";
import { countWordsInContent } from "./notebook-stats";

export interface CoverGradient {
  name: string;
  from: string;
  to: string;
  /** The stored value (CSS), exactly as the web has always written it. */
  value: string;
}

const g = (name: string, from: string, to: string): CoverGradient => ({ name, from, to, value: `linear-gradient(135deg, ${from}, ${to})` });

export const COVER_GRADIENTS: CoverGradient[] = [
  g("sunset", "#f97316", "#ec4899"),
  g("ocean", "#3b82f6", "#14b8a6"),
  g("forest", "#22c55e", "#14b8a6"),
  g("twilight", "#8b5cf6", "#ec4899"),
  g("sunrise", "#eab308", "#f97316"),
  g("midnight", "#1f2937", "#4b5563"),
  g("berry", "#ec4899", "#8b5cf6"),
  g("mint", "#14b8a6", "#22c55e"),
  g("fire", "#ef4444", "#f97316"),
  g("ice", "#3b82f6", "#8b5cf6"),
  g("earth", "#78716c", "#57534e"),
  g("aurora", "#22c55e", "#8b5cf6"),
];

/** Stock photos, served by the website from public/covers/. */
export const COVER_PHOTOS: { name: string; path: string }[] = [
  { name: "mountains", path: "/covers/mountains.jpg" },
  { name: "forest", path: "/covers/forest.jpg" },
  { name: "ocean", path: "/covers/ocean.jpg" },
  { name: "stars", path: "/covers/stars.jpg" },
  { name: "desk", path: "/covers/desk.jpg" },
  { name: "coffee", path: "/covers/coffee.jpg" },
];

export const DEFAULT_COVER_TYPE: CoverType = "color";
export const DEFAULT_COVER_VALUE = "#6366f1";

/** Upload rules (the server checks them again). */
export const COVER_UPLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const COVER_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** "linear-gradient(135deg, #a, #b)" → its angle and two colours, or null. */
export function parseGradient(css: string | null | undefined): { angle: number; from: string; to: string } | null {
  if (!css) return null;
  const m = /linear-gradient\(\s*(-?\d+(?:\.\d+)?)deg\s*,\s*(#[0-9a-f]{3,8})[^,]*,\s*(#[0-9a-f]{3,8})/i.exec(css);
  if (!m) return null;
  return { angle: Number(m[1]), from: m[2], to: m[3] };
}

/** Darken a #rrggbb by mixing with black (the web's `color-mix(… 78%, #000)`). */
export function shade(hex: string, keep = 0.78): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * keep));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export type CoverPaint =
  | { kind: "gradient"; angle: number; from: string; to: string }
  | { kind: "image"; uri: string };

/**
 * How to draw a cover. A colour is a subtle same-hue gradient (the web's
 * design call), a gradient is drawn as stored, a photo or upload is an image
 * (site paths made absolute with `webUrl`).
 */
export function coverPaint(nb: { coverType?: string | null; coverValue?: string | null }, webUrl: string): CoverPaint {
  const v = nb.coverValue ?? "";
  switch (nb.coverType) {
    case "gradient": {
      const p = parseGradient(v);
      if (p) return { kind: "gradient", ...p };
      break;
    }
    case "photo":
    case "custom":
      if (v) return { kind: "image", uri: v.startsWith("/") ? `${webUrl.replace(/\/+$/, "")}${v}` : v };
      break;
    case "color":
      if (/^#[0-9a-f]{6}$/i.test(v)) return { kind: "gradient", angle: 150, from: shade(v), to: v };
      break;
  }
  return { kind: "gradient", angle: 150, from: shade(DEFAULT_COVER_VALUE), to: DEFAULT_COVER_VALUE };
}

/** The colour a goal's progress bar uses: the notebook's own colour, else null (the accent). */
export function goalBarColour(nb: { coverType?: string | null; coverValue?: string | null }): string | null {
  return nb.coverType === "color" && nb.coverValue ? nb.coverValue : null;
}

/** Words in a set of notebooks' own notes (not in Trash). */
export function wordsIn(notebookIds: Iterable<string>, notes: { notebookId?: string | null; content?: string | null; deletedAt?: unknown }[]): number {
  const ids = new Set(notebookIds);
  let words = 0;
  for (const n of notes) {
    if (n.deletedAt || !n.notebookId || !ids.has(n.notebookId)) continue;
    words += countWordsInContent(n.content || "");
  }
  return words;
}

/** Progress towards a word goal, as the web shows it: whole percent, capped at 100. */
export function goalProgress(words: number, goal: number | null | undefined): { pct: number; label: string } | null {
  const target = Math.floor(goal || 0);
  if (target <= 0) return null;
  const pct = Math.min(100, Math.round((words / target) * 100));
  return { pct, label: `${pct}% of ${target.toLocaleString("en-US")}` };
}

/** A typed word goal: a whole number of words (0 clears it), at most 10 million. */
export function parseWordGoal(text: string): number | null {
  const t = text.replace(/[,\s]/g, "");
  if (t === "") return 0;
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= 10_000_000 ? n : null;
}
