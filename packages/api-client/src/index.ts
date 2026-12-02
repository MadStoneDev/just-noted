// Typed client for /api/v1/* (docs/mobile/PLAN.md §1, "packages/api-client").
// The request and response shapes mirror the route handlers in
// src/app/api/v1 and the service behind them (lib/notes-service.ts). Account
// notes only: guest notes stay on the phone.
//
// Every call resolves to an ApiResult; it never throws for an HTTP error. A
// network failure is `{ ok: false, status: 0 }`. Callers decide what to retry
// with `isRetryable`.

import type { CombinedNote } from "@justnoted/core";
import type { ConflictCopySpec } from "@justnoted/core/background-conflict";
import type { Notebook, NotebookColour, NotebookGoal } from "@justnoted/core/notebook";
import type { SubscriptionTier } from "@justnoted/core/subscription";

export type Fetch = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  json(): Promise<unknown>;
}>;

export interface ClientConfig {
  /** e.g. "https://justnoted.app" (no trailing slash). */
  baseUrl: string;
  fetch: Fetch;
  /** The current Supabase access token, or null when signed out. */
  accessToken: () => Promise<string | null>;
  /** Per-request timeout (ms). Default 20 s. */
  timeoutMs?: number;
}

export type ApiResult<T> =
  | ({ ok: true; status: number } & T)
  | { ok: false; status: number; error: string; body?: Record<string, unknown> };

/** Worth retrying later: offline, timeout, rate-limited or a server error. */
export function isRetryable(r: { ok: boolean; status: number }): boolean {
  return !r.ok && (r.status === 0 || r.status === 408 || r.status === 429 || r.status >= 500);
}

/** The server has no /api/v1 (not deployed yet). Retryable; not a missing note. */
export const API_UNAVAILABLE = "api_unavailable";

export interface SaveContentInput {
  content: string;
  goal?: number;
  goalType?: string;
  baseVersion?: number;
  /** Background write: on a conflict the server keeps its note and saves this text as this copy. */
  conflictCopy?: ConflictCopySpec;
  collabState?: string;
}

export interface SaveContentResult {
  version?: number;
  conflicted?: boolean;
  merged?: boolean;
  copyId?: string;
}

export interface NoteFields {
  title?: string;
  isPinned?: boolean;
  isPrivate?: boolean;
  isCollapsed?: boolean;
  order?: number;
  /** Move the note into this notebook (uuid), or out of any notebook (null). */
  notebookId?: string | null;
}

export interface CreateNotebookInput {
  /** A flat colour cover (one of core's NOTEBOOK_COVER_COLOURS, or any hex set on the web). */
  coverType?: "color";
  coverValue?: string;
  name: string;
  colour?: NotebookColour;
  isPrivate?: boolean;
  /** A top-level notebook to nest under (one level only). */
  parentId?: string | null;
  description?: string | null;
  goal?: NotebookGoal;
}

export interface UpdateNotebookInput {
  /** A flat colour cover (one of core's NOTEBOOK_COVER_COLOURS, or any hex set on the web). */
  coverType?: "color";
  coverValue?: string;
  name?: string;
  colour?: NotebookColour;
  isPrivate?: boolean;
  /** The legacy hidden flag (cleared with isPrivate on "Make public"). */
  isHidden?: boolean;
  /** null = move to top level. */
  parentId?: string | null;
  description?: string | null;
  goal?: NotebookGoal;
  sortIndex?: number;
  displayOrder?: number;
}

/**
 * A plan limit refusal (403) carries `body.limit` (e.g. "notebooks") and
 * `body.max`; `error` is the web's message.
 */
export function planLimitOf(r: { ok: boolean; status: number; body?: Record<string, unknown> }): { limit: string; max: number } | null {
  if (r.ok || r.status !== 403 || typeof r.body?.limit !== "string") return null;
  return { limit: r.body.limit, max: typeof r.body.max === "number" ? r.body.max : -1 };
}

export interface NoteVersion {
  id: string;
  title: string;
  content: string;
  contentFormat: "markdown" | "html";
  /** ms since epoch. */
  createdAt: number;
}

export interface SaveVersionInput {
  title: string;
  content: string;
  contentFormat?: "markdown" | "html";
  /** Default "autosave" (capped and trimmed by plan); "safety" is never trimmed. */
  reason?: "autosave" | "safety";
  noteVersion?: number;
}

/** A trashed note still recoverable, as the web's Trash shows it. */
export type TrashedNote = CombinedNote & { deletedAt: number; recoverableUntil: number };

export interface TrashList {
  notes: TrashedNote[];
  /** The window the Trash honours now (days). */
  retentionDays: number;
  /** Downgrade grace anchor (ms) or null. */
  graceAnchor: number | null;
}

export interface PlanInfo {
  tier: SubscriptionTier;
  /** -1 = unlimited. */
  limits: { maxNotes: number; maxNotebooks: number; maxEditCollaborators: number; autosaveVersionCap: number };
  retention: {
    trashDays: number;
    trashOptions: number[];
    retentionDays: number;
    scribeRetentionPref: number;
    graceAnchor: string | null;
  };
  features: { editCollaboration: boolean; versionHistoryRangeFilter: boolean; export: boolean; templates: boolean };
  notebookCount: number;
}

export interface RoadmapVoteResult {
  voted: boolean;
  count: number;
}

export interface RoadmapSuggestionInput {
  title: string;
  body: string;
  category: "fix" | "feature";
}

export type ShareRole = "view" | "edit";

/** A note's sharing, as the owner's share sheet shows it (the web's getUsers). */
export interface ShareState {
  shortcode: string | null;
  users: { username: string; role: ShareRole }[];
  linkPermission: "off" | "view" | "edit" | "published";
  /** The owner's plan allows editors (Scribe). */
  canCollaborate: boolean;
  /** Named editors allowed on one note; -1 = unlimited. */
  maxCollaborators: number;
}

/** A note shared with me (the web's SharedListItem, "granted" / "saved"). */
export interface SharedItem {
  shortcode: string;
  title: string;
  source: "owned" | "granted" | "saved";
  noteId?: string;
  /** The owner's handle ("Anonymous" when the share hides it). */
  owner?: string;
  ownerAvatar?: string | null;
  linkPermission?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  pinned?: boolean;
  hidden?: boolean;
  sortOrder?: number;
  /** My own tags on it (they show only in Shared). */
  tagIds?: string[];
}

/** A note shared with me, opened (the web's getByShortcode). */
export interface SharedNote {
  id: string;
  title: string;
  content: string;
  content_format?: string;
  updated_at?: string;
  created_at?: string;
  authorUsername: string;
  authorAvatar: string | null;
  canEdit: boolean;
  /** I'd be an editor, but the owner's plan doesn't include shared editing now. */
  editBlockedByOwnerPlan?: boolean;
  shareInfo?: { shortcode: string; linkPermission: string; isAnonymous: boolean };
}

/** The collab doc's target: the owner's note id, or a recipient's shortcode. */
export type CollabTarget = { noteId: string } | { shortcode: string };

export function createApiClient(cfg: ClientConfig) {
  const timeoutMs = cfg.timeoutMs ?? 20_000;

  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const token = await cfg.accessToken();
    if (!token) return { ok: false, status: 401, error: "User not authenticated" };
    headers.Authorization = `Bearer ${token}`;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const res = await cfg.fetch(`${cfg.baseUrl}/api/v1${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller?.signal,
      });
      let data: Record<string, unknown> = {};
      try {
        const j = await res.json();
        if (j && typeof j === "object") data = j as Record<string, unknown>;
      } catch {
        // empty / non-JSON body
      }
      // A 404/405 that isn't one of our JSON results (Next's HTML "not found"
      // page) means the server doesn't have /api/v1 yet: not "this note is
      // gone". Retryable, so the app keeps the write queued.
      if ((res.status === 404 || res.status === 405) && !("success" in data)) {
        return { ok: false, status: 503, error: API_UNAVAILABLE };
      }
      if (res.status >= 200 && res.status < 300 && data.success !== false) {
        return { ...(data as T), ok: true, status: res.status };
      }
      return {
        ok: false,
        status: res.status >= 200 && res.status < 300 ? 500 : res.status,
        error: typeof data.error === "string" ? data.error : `HTTP ${res.status}`,
        body: data,
      };
    } catch (e) {
      return { ok: false, status: 0, error: e instanceof Error ? e.message : "network error" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const id = (noteId: string) => encodeURIComponent(noteId);

  return {
    notes: {
      list: () => call<{ notes: CombinedNote[] }>("GET", "/notes"),
      get: (noteId: string) => call<{ note: CombinedNote }>("GET", `/notes/${id(noteId)}`),
      create: (note: Partial<CombinedNote> & { id: string }) =>
        call<{ note: CombinedNote }>("POST", "/notes", { note }),
      save: (noteId: string, input: SaveContentInput) =>
        call<SaveContentResult>("PATCH", `/notes/${id(noteId)}`, input),
      fields: (noteId: string, fields: NoteFields) => call<object>("PATCH", `/notes/${id(noteId)}/fields`, fields),
      trash: (noteId: string) => call<object>("DELETE", `/notes/${id(noteId)}`),
      restore: (noteId: string) => call<object>("POST", `/notes/${id(noteId)}/restore`),
      purge: (noteId: string) => call<object>("POST", `/notes/${id(noteId)}/purge`),
      /** Recoverable trashed notes only (past-window ones hidden, as on the web). */
      listTrash: () => call<TrashList>("GET", "/notes/trash"),
      /** Newest first. `range` (ISO) applies only when the plan allows it (`canFilter`). */
      versions: (noteId: string, range?: { from?: string | null; to?: string | null }) => {
        const q = new URLSearchParams();
        if (range?.from) q.set("from", range.from);
        if (range?.to) q.set("to", range.to);
        const qs = q.toString();
        return call<{ versions: NoteVersion[]; canFilter: boolean }>(
          "GET",
          `/notes/${id(noteId)}/versions${qs ? `?${qs}` : ""}`,
        );
      },
      saveVersion: (noteId: string, input: SaveVersionInput) =>
        call<object>("POST", `/notes/${id(noteId)}/versions`, input),
    },
    notebooks: {
      /** A Draft account at its cap gets a 403: see planLimitOf. */
      create: (input: CreateNotebookInput) => call<{ notebook: Notebook }>("POST", "/notebooks", input),
      update: (notebookId: string, updates: UpdateNotebookInput) =>
        call<{ notebook: Notebook }>("PATCH", `/notebooks/${id(notebookId)}`, updates),
      /** Its notes become loose. Removing one that's already gone succeeds. */
      remove: (notebookId: string) => call<object>("DELETE", `/notebooks/${id(notebookId)}`),
    },
    me: {
      plan: () => call<PlanInfo>("GET", "/me/plan"),
    },
    /** Server settings the app follows (whether presence channels are private, as on the web). */
    config: () => call<{ realtime: { privatePresence: boolean } }>("GET", "/config"),
    sharing: {
      /** Who has access to my note. */
      get: (noteId: string) => call<ShareState>("GET", `/notes/${id(noteId)}/share`),
      /**
       * Share with a person by email, or change their role. Refusals the web
       * gives too: 403 UPGRADE_REQUIRED (editors need Scribe), 403
       * COLLAB_LIMIT (body.limit editors), 404 "No JustNoted account uses that email".
       */
      add: (noteId: string, email: string, role: ShareRole) =>
        call<{ shortcode: string }>("POST", `/notes/${id(noteId)}/share`, { email, role }),
      /** Change the role of someone who already has access (by handle). */
      setRole: (noteId: string, username: string, role: ShareRole) =>
        call<{ shortcode: string }>("POST", `/notes/${id(noteId)}/share`, { username, role }),
      remove: (noteId: string, username: string) =>
        call<object>("DELETE", `/notes/${id(noteId)}/share/people?username=${encodeURIComponent(username)}`),
      /** Everyone and the link. */
      stop: (noteId: string) => call<object>("DELETE", `/notes/${id(noteId)}/share`),
    },
    shared: {
      list: () => call<{ notes: SharedItem[] }>("GET", "/shared"),
      get: (shortcode: string) => call<{ note: SharedNote }>("GET", `/shared/${encodeURIComponent(shortcode)}`),
      /** An editor's save (a projection of the shared doc). */
      save: (shortcode: string, input: { title: string; content: string; contentFormat?: "markdown" | "html" }) =>
        call<object>("PATCH", `/shared/${encodeURIComponent(shortcode)}`, input),
    },
    collab: {
      /** state null: the note has no doc yet. A failure is never "no doc". */
      load: (target: CollabTarget) => {
        const q = "noteId" in target ? `noteId=${id(target.noteId)}` : `shortcode=${encodeURIComponent(target.shortcode)}`;
        return call<{ state: string | null }>("GET", `/collab?${q}`);
      },
      /** Merged into the stored doc; the answer is the merged state. */
      save: (target: CollabTarget, state: string) => call<{ state?: string }>("POST", "/collab", { ...target, state }),
    },
    roadmap: {
      /** The caller's voted item ids (the items themselves are read from Supabase under RLS). */
      votes: () => call<{ itemIds: string[] }>("GET", "/roadmap/votes"),
      /** Toggle the caller's vote; the answer is the server's state. */
      vote: (itemId: string) => call<RoadmapVoteResult>("POST", `/roadmap/${encodeURIComponent(itemId)}/vote`),
      /** Saved hidden (under review) until an admin approves it. */
      suggest: (input: RoadmapSuggestionInput) => call<object>("POST", "/roadmap/suggestions", input),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
