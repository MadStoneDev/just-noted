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

export type Fetch = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string | FormData; signal?: AbortSignal }) => Promise<{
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
  /**
   * A cover from the pickers: a colour (a hex), one of core's COVER_GRADIENTS
   * values, or one of COVER_PHOTOS' paths. Uploads use notebooks.uploadCover.
   */
  coverType?: "color" | "gradient" | "photo";
  coverValue?: string;
  /** The web's word goal for the notebook's notes; 0 clears it. */
  wordGoal?: number;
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
  /** The link's settings (the web's share sheet). */
  hasPassword?: boolean;
  expiresAt?: string | null;
  isAnonymous?: boolean;
  viewCount?: number;
}

/** The link's settings, as the web's share sheet saves them. */
export interface ShareLinkInput {
  linkPermission: "off" | "view" | "edit";
  /** Hide my name on the link (never for a Can edit link). */
  isAnonymous: boolean;
  /** Absent: keep the current password. null: remove it. Text: set it. */
  password?: string | null;
  /** ISO time, or null: never expires. */
  expiresAt: string | null;
}

/** A chat message's quote of the note: Yjs relative positions, and the quoted text. */
export interface ChatAnchor {
  relStart: string;
  relEnd: string;
  quote: string;
}

/** A chat message as the web shows it (lib/chat.ts ChatMessageView). */
export interface ChatMessage {
  id: string;
  kind: "text" | "image" | "gif" | "audio" | "system";
  body: string | null;
  authorId: string | null;
  authorName: string;
  authorAvatar: string | null;
  isOwn: boolean;
  isDeleted: boolean;
  isEdited: boolean;
  replyTo: string | null;
  createdAt: string;
  hasMedia: boolean;
  anchor: ChatAnchor | null;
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

export type BillingPlatform = "ios" | "android";
export type BillingOwner = "stripe" | "manual" | "app_store" | "play_store";
/** GET /api/v1/billing/status (src/lib/billing-status.ts on the server). */
export interface BillingStatus {
  tier: "draft" | "scribe";
  owner: BillingOwner;
  canPurchase: boolean;
  block: "already_scribe" | "billing_issue" | "iap_off" | "unknown_platform" | null;
  iap: boolean;
  plan: {
    interval: "month" | "year" | null;
    productId: string | null;
    periodEnd: string | null;
    willRenew: boolean | null;
    compUntil: string | null;
    billingIssue: boolean;
  };
  doubleBilled: boolean;
}

export function createApiClient(cfg: ClientConfig) {
  const timeoutMs = cfg.timeoutMs ?? 20_000;

  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    /** The route needs no sign-in (GET /config): sent without a token when there's none. */
    open = false,
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { Accept: "application/json" };
    // A FormData body (an image upload) sets its own multipart Content-Type.
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";
    const token = await cfg.accessToken();
    if (!token && !open) return { ok: false, status: 401, error: "User not authenticated" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const res = await cfg.fetch(`${cfg.baseUrl}/api/v1${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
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
      /** Upload a cover image (form field `file`); the notebook's cover becomes it. */
      uploadCover: (notebookId: string, form: FormData) => call<{ url: string }>("POST", `/notebooks/${id(notebookId)}/cover`, form),
    },
    me: {
      plan: () => call<PlanInfo>("GET", "/me/plan"),
      /** In-app account deletion (the web's: 30-day grace, Stripe cancelled; store plans are not). */
      deletion: {
        get: () => call<{ pending: boolean; purgeAt: string | null }>("GET", "/me/deletion"),
        request: (confirm: string) => call<{ purgeAt: string | null }>("POST", "/me/deletion", { confirm }),
        restore: () => call<Record<string, never>>("DELETE", "/me/deletion"),
      },
    },
    /**
     * Server settings the app follows: whether presence and live-editing
     * (yjs) channels are private, as on the web (one setting for both;
     * `privateCollab` is absent on servers from before the yjs migration),
     * and whether Scribe is sold in the app on each platform (`iap`, absent on
     * servers from before milestone (f): treat as off), and "Speak a note"
     * (`speakNote`, absent on older servers: off). Works signed out too.
     */
    config: () =>
      call<{ realtime: { privatePresence: boolean; privateCollab?: boolean }; iap?: { ios: boolean; android: boolean }; speakNote?: boolean }>("GET", "/config", undefined, true),
    /** In-app purchase of Scribe (milestone f). */
    billing: {
      /** The plan as the app shows it, and whether this account may buy here (the paywall guard). */
      status: (platform: BillingPlatform) => call<BillingStatus>("GET", `/billing/status?platform=${platform}`),
      /** Right after a purchase or restore: the server re-reads the stores and answers with the new status. */
      sync: (platform: BillingPlatform) => call<BillingStatus>("POST", "/billing/sync", { platform }),
    },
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
      /** The link's settings; the answer is the new state (as get). 403 UPGRADE_REQUIRED: a Can edit link needs Scribe. */
      setLink: (noteId: string, input: ShareLinkInput) => call<ShareState>("PUT", `/notes/${id(noteId)}/share/link`, input),
    },
    shared: {
      list: () => call<{ notes: SharedItem[] }>("GET", "/shared"),
      get: (shortcode: string) => call<{ note: SharedNote }>("GET", `/shared/${encodeURIComponent(shortcode)}`),
      /** An editor's save (a projection of the shared doc). `title` only for a rename: absent keeps the note's. */
      save: (shortcode: string, input: { title?: string; content: string; contentFormat?: "markdown" | "html" }) =>
        call<object>("PATCH", `/shared/${encodeURIComponent(shortcode)}`, input),
      /** Pin or hide it in my own view (saved notes can't be hidden). */
      setPrefs: (shortcode: string, input: { source: "granted" | "saved"; pinned?: boolean; hidden?: boolean }) =>
        call<object>("PATCH", `/shared/${encodeURIComponent(shortcode)}/prefs`, input),
      /** My manual order for one list. */
      order: (source: "granted" | "saved", shortcodes: string[]) => call<object>("PUT", "/shared/order", { source, shortcodes }),
    },
    chat: {
      /** available: I take part and the note is shared; canSend: the owner's plan allows chat. */
      list: (noteId: string) =>
        call<{ available: boolean; canSend: boolean; messages: ChatMessage[]; unread: number }>("GET", `/notes/${id(noteId)}/chat`),
      unread: (noteId: string) => call<{ available: boolean; unread: number }>("GET", `/notes/${id(noteId)}/chat?unread=1`),
      send: (noteId: string, body: string, anchor?: ChatAnchor | null) =>
        call<object>("POST", `/notes/${id(noteId)}/chat`, { body, anchor: anchor ?? null }),
      /** Step 1 of an attachment: a short-lived upload URL (PUT the file there). */
      mediaUpload: (noteId: string, input: { kind: "image" | "gif" | "audio"; mime: string; size: number }) =>
        call<{ url: string; key: string }>("POST", `/notes/${id(noteId)}/chat/media`, input),
      /** Step 2: post the uploaded attachment, with an optional caption. */
      sendMedia: (noteId: string, input: { key: string; kind: "image" | "gif" | "audio"; mime: string; size: number; body: string | null }) =>
        call<object>("POST", `/notes/${id(noteId)}/chat`, input),
      markRead: (noteId: string) => call<object>("POST", `/notes/${id(noteId)}/chat/read`),
      edit: (messageId: string, body: string) => call<object>("PATCH", `/chat/${id(messageId)}`, { body }),
      remove: (messageId: string) => call<object>("DELETE", `/chat/${id(messageId)}`),
      mediaUrl: (messageId: string) => call<{ url: string; expiresInSeconds: number }>("GET", `/chat/${id(messageId)}/media`),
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
