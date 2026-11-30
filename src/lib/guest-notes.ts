// Guest ("local") notes in Valkey, shared by the server action
// (src/app/actions/notes.ts, noteOperation("redis", …)) and the mobile API
// (src/app/api/v1/guest). `userId` is the guest id: the caller has already
// decided the request may act for it (the action trusts the browser as before;
// the API checks the device secret, lib/api/guest-auth.ts).
//
// Not a "use server" file.

import {
  readAllNotes,
  putNote,
  putNotes,
  deleteNote as hdelNote,
  casUpdateNote,
  getNote,
} from "@/utils/redis/note-store";
import {
  isValidConflictCopy,
  isBackgroundBase,
  type ConflictCopySpec,
} from "@/utils/background-conflict";
import type { RedisNote, CreateNoteInput } from "@/types/combined-notes";
import {
  validateUserId,
  validateGoalType,
  validateNoteContent,
  validateNoteTitle,
  validateNoteContentLength,
  isValidUUID,
} from "@/utils/validation";

// ===========================
// TYPES
// ===========================
export type NoteOperationParams =
  | { operation: "create"; userId: string; note: CreateNoteInput | RedisNote }
  | {
      operation: "update";
      userId: string;
      noteId: string;
      content: string;
      goal?: number;
      goalType?: string;
      baseVersion?: number; // Phase 2: best-effort optimistic concurrency
      /** Background (queue replay) write: keep the stored note on a conflict and
       * save this text as the given conflicted copy. See background-conflict. */
      conflictCopy?: ConflictCopySpec;
      /** With conflictCopy and no baseVersion: when a queue entry from an older
       * build was queued (see decideBackgroundWrite). */
      queuedAt?: number;
    }
  | { operation: "updateTitle"; userId: string; noteId: string; title: string }
  | {
      operation: "updatePin";
      userId: string;
      noteId: string;
      isPinned: boolean;
    }
  | {
      operation: "updatePrivacy";
      userId: string;
      noteId: string;
      isPrivate: boolean;
    }
  | {
      operation: "updateCollapsed";
      userId: string;
      noteId: string;
      isCollapsed: boolean;
    }
  | { operation: "updateOrder"; userId: string; noteId: string; order: number }
  | { operation: "delete"; userId: string; noteId: string }
  | { operation: "getAll"; userId: string }
  | {
      operation: "batchUpdateOrders";
      userId: string;
      updates: { id: string; order: number }[];
    };

// ===========================
// UTILITY FUNCTIONS
// ===========================

/**
 * Validates Redis userId: must be non-empty AND valid UUID format.
 * Prevents key injection and limits attack surface to UUID guessing (2^122 entropy).
 * @throws Error if userId is invalid
 */
function validateRedisUserId(userId: string): void {
  validateUserId(userId);
  if (!isValidUUID(userId)) {
    throw new Error("Invalid user ID format: must be a valid UUID");
  }
}

// The legacy whole-array read/write helpers are gone: notes now live in a
// per-note hash (utils/redis/note-store). Crucially, nothing SETs a string over
// the key any more — writes only HSET/HDEL fields — so a partial migration can
// never be clobbered.

function createNoteInputToRedisNote(
  input: CreateNoteInput,
  userId: string,
): RedisNote {
  const now = Date.now();
  return {
    id: input.id,
    author: userId,
    title: input.title,
    content: input.content,
    pinned: input.pinned ?? false,
    isPrivate: input.isPrivate ?? false,
    isCollapsed: input.isCollapsed ?? false,
    order: input.order ?? 0,
    createdAt: now,
    updatedAt: now,
    goal: input.goal || 0,
    goal_type: validateGoalType(input.goal_type),
  };
}

// ===========================
// REDIS HELPER: Update Single Field
// ===========================

/**
 * Generic helper to update a single field in a Redis note
 * Eliminates code duplication across pin/privacy/collapsed/order updates
 */
async function updateRedisNoteField<K extends keyof RedisNote>(
  userId: string,
  noteId: string,
  field: K,
  value: RedisNote[K],
): Promise<{ success: boolean; error?: string }> {
  try {
    validateRedisUserId(userId);

    // Per-note read-modify-write on a single hash field — no other note is
    // touched, so metadata changes can't clobber a concurrent content save on a
    // different note. Bump version so reconcile/realtime see the change.
    const cur = await getNote(userId, noteId);
    if (!cur) return { success: false, error: "Note not found" };

    const updated: RedisNote = {
      ...cur,
      [field]: value,
      updatedAt: Date.now(),
      version: (cur.version ?? 1) + 1,
    };
    await putNote(userId, updated);

    return { success: true };
  } catch (error) {
    console.error(`Failed to update ${String(field)}:`, error);
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// ===========================
// REDIS OPERATIONS
// ===========================
// Notes live in one Valkey hash per user, one field per note, with an atomic
// per-note compare-and-set (see utils/redis/note-store.ts). This resolved the
// old single-JSON-key limitation (H9).
export async function guestNoteOperation(params: NoteOperationParams) {
  const { operation } = params;

  try {
    switch (operation) {
      case "create": {
        const { userId, note } = params;
        validateRedisUserId(userId);

        if (!note?.id?.trim()) {
          return {
            success: false,
            error: "Invalid note data: Note must have an ID",
          };
        }

        let newNote: RedisNote;
        if ("createdAt" in note && "updatedAt" in note) {
          newNote = note;
        } else {
          newNote = createNoteInputToRedisNote(note as CreateNoteInput, userId);
        }
        if (newNote.version == null) newNote.version = 1;

        await putNote(userId, newNote);
        return { success: true, notes: [newNote] };
      }

      case "update": {
        const { userId, noteId, content, goal = 0, goalType = "", baseVersion, conflictCopy, queuedAt } = params;
        validateRedisUserId(userId);

        if (
          conflictCopy !== undefined &&
          (!isValidConflictCopy(conflictCopy) ||
            !isBackgroundBase(baseVersion !== undefined ? { version: baseVersion } : { queuedAt }))
        ) {
          return { success: false, error: "Invalid data" };
        }

        if (!validateNoteContent(content)) {
          return {
            success: false,
            error: "Invalid content: Content must be a string",
          };
        }

        // Validate content length
        const contentLengthValidation = validateNoteContentLength(content);
        if (!contentLengthValidation.valid) {
          return {
            success: false,
            error: contentLengthValidation.error || "Content too long",
          };
        }

        // Atomic per-note compare-and-set (Lua). Concurrent saves to different
        // notes never collide; a stale write preserves the existing content as a
        // conflicted-copy field in the same atomic step.
        const res = await casUpdateNote(
          userId,
          noteId,
          { content, goal: goal || 0, goalType: validateGoalType(goalType) },
          baseVersion,
          conflictCopy,
          conflictCopy && baseVersion === undefined ? queuedAt : undefined,
        );
        if (!res.success) {
          const notFound = res.error === "not_found";
          return {
            success: false,
            error: notFound
              ? `Note ${noteId} not found. Please refresh and try again.`
              : res.error || "Update failed",
          };
        }
        return { success: true, version: res.version, conflicted: !!res.conflicted };
      }

      case "updateTitle": {
        const { userId, noteId, title } = params;

        if (!validateNoteTitle(title)) {
          return {
            success: false,
            error: "Invalid title: Title cannot be empty",
          };
        }

        return updateRedisNoteField(userId, noteId, "title", title.trim());
      }

      case "updatePin": {
        const { userId, noteId, isPinned } = params;
        return updateRedisNoteField(userId, noteId, "pinned", isPinned);
      }

      case "updatePrivacy": {
        const { userId, noteId, isPrivate } = params;
        return updateRedisNoteField(userId, noteId, "isPrivate", isPrivate);
      }

      case "updateCollapsed": {
        const { userId, noteId, isCollapsed } = params;
        return updateRedisNoteField(userId, noteId, "isCollapsed", isCollapsed);
      }

      case "updateOrder": {
        const { userId, noteId, order } = params;

        // Validate order is a valid number
        if (typeof order !== "number" || order < 0) {
          return {
            success: false,
            error: "Invalid order: Order must be a non-negative number",
          };
        }

        return updateRedisNoteField(userId, noteId, "order", order);
      }

      case "delete": {
        const { userId, noteId } = params;
        validateRedisUserId(userId);

        const removed = await hdelNote(userId, noteId);
        if (!removed) return { success: false, error: "Note not found" };
        return { success: true };
      }

      case "getAll": {
        const { userId } = params;
        validateRedisUserId(userId);
        const notes = await readAllNotes(userId);
        return { success: true, notes };
      }

      case "batchUpdateOrders": {
        const { userId, updates } = params;
        validateRedisUserId(userId);

        const invalidOrder = updates.find(
          (u) => typeof u.order !== "number" || u.order < 0,
        );
        if (invalidOrder) {
          return { success: false, error: "Invalid order value in batch update" };
        }

        const currentNotes = await readAllNotes(userId);
        const updateMap = new Map(updates.map((u) => [u.id, u.order]));
        const changed = currentNotes
          .filter((n) => updateMap.has(n.id))
          .map((n) => ({ ...n, order: updateMap.get(n.id)!, updatedAt: Date.now() }));

        await putNotes(userId, changed);
        return { success: true };
      }

      default:
        return { success: false, error: "Unknown operation" };
    }
  } catch (error) {
    console.error(`❌ Redis operation ${operation} failed:`, error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Failed to ${operation}: ${errorMessage}` };
  }
}
