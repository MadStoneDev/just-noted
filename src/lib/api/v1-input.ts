// Request-body parsing for the /api/v1 notebook and version routes. Only
// shapes are checked here; the rules (name length, description, goal, nesting,
// the plan's caps) are the services' (lib/notebooks-service.ts,
// lib/versions-service.ts), the same code the web runs.
import { isCoverHex } from "@justnoted/core/notebook-tree";
import {
  NOTEBOOK_COLOURS,
  type CreateNotebookInput,
  type NotebookColour,
  type NotebookGoal,
  type UpdateNotebookInput,
} from "@/types/notebook";
import { isNoteId } from "@/lib/api/v1";
import { validateNoteContentLength, validateNoteTitleLength } from "@/utils/validation";

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
type Body = Record<string, unknown>;

const isOrder = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function parseGoal(v: unknown): Parsed<NotebookGoal> {
  if (v === null) return { ok: true, value: null };
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Body;
    return { ok: true, value: { type: o.type as "daily" | "total", target: o.target as number } };
  }
  return { ok: false, error: "Invalid goal" };
}

/** Fields shared by create and update. Mutates `out`; returns an error or null. */
function common(b: Body, out: CreateNotebookInput | UpdateNotebookInput): string | null {
  if (b.name !== undefined) {
    if (typeof b.name !== "string") return "Invalid name";
    out.name = b.name;
  }
  if (b.colour !== undefined) {
    if (!(NOTEBOOK_COLOURS as unknown[]).includes(b.colour)) return "Invalid colour";
    out.colour = b.colour as NotebookColour;
  }
  if (b.isPrivate !== undefined) {
    if (typeof b.isPrivate !== "boolean") return "Invalid isPrivate";
    out.isPrivate = b.isPrivate;
  }
  // A flat colour cover (the web editor's colour swatches). Gradient, photo
  // and uploaded covers stay on the web for now.
  if (b.coverType !== undefined || b.coverValue !== undefined) {
    if (b.coverType !== "color" || !isCoverHex(b.coverValue)) return "Invalid cover colour";
    out.coverType = "color";
    out.coverValue = b.coverValue;
  }
  if (b.description !== undefined) {
    if (b.description !== null && typeof b.description !== "string") return "Invalid description";
    out.description = b.description as string | null;
  }
  if (b.goal !== undefined) {
    const g = parseGoal(b.goal);
    if (!g.ok) return g.error;
    out.goal = g.value;
  }
  if (b.parentId !== undefined) {
    if (b.parentId !== null && !isNoteId(b.parentId)) return "Invalid parentId";
    out.parentId = b.parentId as string | null;
  }
  return null;
}

/** POST /api/v1/notebooks {name, colour?, isPrivate?, parentId?, description?, goal?} */
export function parseCreateNotebook(b: Body | undefined): Parsed<CreateNotebookInput> {
  if (!b) return { ok: false, error: "Invalid data" };
  if (typeof b.name !== "string") return { ok: false, error: "Invalid name" };
  const out: CreateNotebookInput = { name: b.name };
  const err = common(b, out);
  return err ? { ok: false, error: err } : { ok: true, value: out };
}

/**
 * PATCH /api/v1/notebooks/:id {name?, colour?, isPrivate?, isHidden?, parentId?
 * (null = top level), description?, goal?, sortIndex?, displayOrder?}
 */
export function parseUpdateNotebook(b: Body | undefined): Parsed<UpdateNotebookInput> {
  if (!b) return { ok: false, error: "Invalid data" };
  const out: UpdateNotebookInput = {};
  const err = common(b, out);
  if (err) return { ok: false, error: err };
  if (b.sortIndex !== undefined) {
    if (!isOrder(b.sortIndex)) return { ok: false, error: "Invalid sortIndex" };
    out.sortIndex = b.sortIndex;
  }
  if (b.displayOrder !== undefined) {
    if (!isOrder(b.displayOrder)) return { ok: false, error: "Invalid displayOrder" };
    out.displayOrder = b.displayOrder;
  }
  // The legacy "hidden" flag (the web's notebook modal still sets it): "Make
  // public" on the phone clears it with isPrivate, so the notebook shows.
  if (b.isHidden !== undefined) {
    if (typeof b.isHidden !== "boolean") return { ok: false, error: "Invalid isHidden" };
    out.isHidden = b.isHidden;
  }
  if (Object.keys(out).length === 0) return { ok: false, error: "Invalid data: no fields" };
  return { ok: true, value: out };
}

export interface SaveVersionInput {
  title: string;
  content: string;
  contentFormat: "markdown" | "html";
  reason: "autosave" | "safety";
  noteVersion?: number;
}

/** POST /api/v1/notes/:id/versions {title, content, contentFormat?, reason?, noteVersion?} */
export function parseSaveVersion(b: Body | undefined): Parsed<SaveVersionInput> {
  if (!b) return { ok: false, error: "Invalid data" };
  if (typeof b.title !== "string") return { ok: false, error: "Invalid title" };
  if (typeof b.content !== "string") return { ok: false, error: "Invalid content" };
  if (!validateNoteTitleLength(b.title).valid) return { ok: false, error: "Title too long" };
  if (!validateNoteContentLength(b.content).valid) return { ok: false, error: "Content too long" };
  if (b.contentFormat !== undefined && b.contentFormat !== "markdown" && b.contentFormat !== "html") {
    return { ok: false, error: "Invalid contentFormat" };
  }
  if (b.reason !== undefined && b.reason !== "autosave" && b.reason !== "safety") {
    return { ok: false, error: "Invalid reason" };
  }
  if (b.noteVersion !== undefined && b.noteVersion !== null && !isOrder(b.noteVersion)) {
    return { ok: false, error: "Invalid noteVersion" };
  }
  return {
    ok: true,
    value: {
      title: b.title,
      content: b.content,
      contentFormat: (b.contentFormat as "markdown" | "html" | undefined) ?? "markdown",
      reason: (b.reason as "autosave" | "safety" | undefined) ?? "autosave",
      noteVersion: typeof b.noteVersion === "number" ? b.noteVersion : undefined,
    },
  };
}

/** ?from=&to= on GET /api/v1/notes/:id/versions: ISO date-times, both optional. */
export function parseVersionRange(url: string): Parsed<{ from: string | null; to: string | null }> {
  const q = new URL(url).searchParams;
  const from = q.get("from") || null;
  const to = q.get("to") || null;
  for (const [k, v] of [["from", from], ["to", to]] as const) {
    if (v !== null && Number.isNaN(Date.parse(v))) return { ok: false, error: `Invalid ${k}` };
  }
  return { ok: true, value: { from, to } };
}
