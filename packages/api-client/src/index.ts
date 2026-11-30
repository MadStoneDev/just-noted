// Typed client for /api/v1/* (docs/mobile/PLAN.md §1, "packages/api-client").
// The request and response shapes mirror the route handlers in
// src/app/api/v1 and the service functions behind them (lib/notes-service.ts,
// lib/guest-notes.ts, lib/guest-recovery.ts, lib/guest-move.ts).
//
// Every call resolves to an ApiResult; it never throws for an HTTP error. A
// network failure is `{ ok: false, status: 0 }`. Callers decide what to retry
// with `isRetryable`.

import type { CombinedNote, RedisNote } from "@justnoted/core";
import type { ConflictCopySpec } from "@justnoted/core/background-conflict";

export type Fetch = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  json(): Promise<unknown>;
}>;

export interface GuestCredentials {
  guestId: string;
  secret: string;
}

export interface ClientConfig {
  /** e.g. "https://justnoted.app" (no trailing slash). */
  baseUrl: string;
  fetch: Fetch;
  /** The current Supabase access token, or null when signed out. */
  accessToken: () => Promise<string | null>;
  /** This device's guest id and secret. */
  guest: () => Promise<GuestCredentials>;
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

export const GUEST_ID_HEADER = "x-guest-id";
export const GUEST_SECRET_HEADER = "x-guest-secret";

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
}

export interface MoveResult {
  moved: string[];
  failed: string[];
}

export function createApiClient(cfg: ClientConfig) {
  const timeoutMs = cfg.timeoutMs ?? 20_000;

  async function call<T>(
    method: string,
    path: string,
    auth: "user" | "guest" | "both",
    body?: unknown,
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth === "user" || auth === "both") {
      const token = await cfg.accessToken();
      if (!token) return { ok: false, status: 401, error: "User not authenticated" };
      headers.Authorization = `Bearer ${token}`;
    }
    if (auth === "guest" || auth === "both") {
      const g = await cfg.guest();
      headers[GUEST_ID_HEADER] = g.guestId;
      headers[GUEST_SECRET_HEADER] = g.secret;
    }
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
      list: () => call<{ notes: CombinedNote[] }>("GET", "/notes", "user"),
      get: (noteId: string) => call<{ note: CombinedNote }>("GET", `/notes/${id(noteId)}`, "user"),
      create: (note: Partial<CombinedNote> & { id: string }) =>
        call<{ note: CombinedNote }>("POST", "/notes", "user", { note }),
      save: (noteId: string, input: SaveContentInput) =>
        call<SaveContentResult>("PATCH", `/notes/${id(noteId)}`, "user", input),
      fields: (noteId: string, fields: NoteFields) => call<object>("PATCH", `/notes/${id(noteId)}/fields`, "user", fields),
      trash: (noteId: string) => call<object>("DELETE", `/notes/${id(noteId)}`, "user"),
      restore: (noteId: string) => call<object>("POST", `/notes/${id(noteId)}/restore`, "user"),
      purge: (noteId: string) => call<object>("POST", `/notes/${id(noteId)}/purge`, "user"),
      listTrash: () => call<{ notes: CombinedNote[] }>("GET", "/notes/trash", "user"),
    },
    guest: {
      list: () => call<{ notes: RedisNote[] }>("GET", "/guest/notes", "guest"),
      create: (note: RedisNote) => call<{ notes: RedisNote[] }>("POST", "/guest/notes", "guest", { note }),
      save: (noteId: string, input: Omit<SaveContentInput, "collabState">) =>
        call<SaveContentResult>("PATCH", `/guest/notes/${id(noteId)}`, "guest", input),
      fields: (noteId: string, fields: NoteFields) =>
        call<object>("PATCH", `/guest/notes/${id(noteId)}/fields`, "guest", fields),
      remove: (noteId: string) => call<object>("DELETE", `/guest/notes/${id(noteId)}`, "guest"),
      revision: () => call<{ revision: number }>("GET", "/guest/revision", "guest"),
      recoveryStatus: () => call<{ exists: boolean }>("GET", "/guest/recovery-key", "guest"),
      createRecoveryKey: () => call<{ key: string }>("POST", "/guest/recovery-key", "guest"),
      /** Authenticated as the CURRENT guest; on success the device secret is valid for the returned id too. */
      recover: (key: string) => call<{ guestId: string }>("POST", "/guest/recover", "guest", { key }),
      /** Authenticated as the recovered (new) guest; moves `fromGuestId`'s notes into it. */
      merge: (fromGuestId: string) => call<{ moved: number }>("POST", "/guest/merge", "guest", { fromGuestId }),
      moveToAccount: (noteIds: string[]) => call<MoveResult>("POST", "/guest/move-to-account", "both", { noteIds }),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
