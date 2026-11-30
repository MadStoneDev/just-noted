"use server";

import { getNotesRevision } from "@/utils/redis/note-store";
import { headers } from "next/headers";
import { guestNoteOperation, type NoteOperationParams as GuestNoteOperationParams } from "@/lib/guest-notes";
import { createClient } from "@/utils/supabase/server";
// Note: revalidatePath removed - client-side state is managed by Zustand
// Calling revalidatePath on every Redis operation caused unnecessary re-renders
import {
  RedisNote,
  CombinedNote,
  combiToSupabase,
  supabaseToCombi,
} from "@/types/combined-notes";
import {
  validateGoalType,
  validateNoteTitle,
  validateNoteContentLength,
  validateNoteTitleLength,
} from "@/utils/validation";

// ===========================
// TYPES
// ===========================
// The guest (Valkey) operations live in lib/guest-notes.ts, shared with the
// mobile API (/api/v1/guest).
type NoteOperationParams = GuestNoteOperationParams;

async function isBotRequest(action: string): Promise<boolean> {
  try {
    const headersList = await headers();
    const isBotHeader = headersList?.get("x-is-bot");
    const isBot = isBotHeader === "true";
    if (isBot) console.log(`🤖 Bot detected, skipping ${action}`);
    return isBot;
  } catch {
    return false;
  }
}

// ===========================
// SUPABASE OPERATIONS
// ===========================
async function handleSupabaseOperation(params: NoteOperationParams) {
  const { operation } = params;

  try {
    const supabase = await createClient();
    const { data: authData, error: authError } = await supabase.auth.getUser();

    if (authError || !authData.user?.id) {
      return { success: false, error: "User not authenticated" };
    }

    const userId = authData.user.id;

    switch (operation) {
      case "create": {
        const { note } = params;
        const supabaseNote = combiToSupabase({
          ...note,
          author: userId,
          goal_type: validateGoalType((note as any).goal_type),
        } as CombinedNote);

        const { data, error } = await supabase
          .from("notes")
          .insert(supabaseNote)
          .select()
          .single();

        if (error) {
          return { success: false, error: `Database error: ${error.message}` };
        }

        return { success: true, note: supabaseToCombi(data) };
      }

      case "update": {
        const { noteId, content, goal = 0, goalType = "" } = params;

        // Validate content length
        const contentLengthValidation = validateNoteContentLength(content);
        if (!contentLengthValidation.valid) {
          return {
            success: false,
            error: contentLengthValidation.error || "Content too long",
          };
        }

        const { error } = await supabase
          .from("notes")
          .update({
            content,
            goal: goal || 0,
            goal_type: validateGoalType(goalType),
            updated_at: new Date().toISOString(),
          })
          .eq("id", noteId)
          .eq("author", userId);

        if (error) {
          return { success: false, error: error.message };
        }

        return { success: true };
      }

      case "updateTitle": {
        const { noteId, title } = params;

        if (!validateNoteTitle(title)) {
          return {
            success: false,
            error: "Invalid title: Title cannot be empty",
          };
        }

        // Validate title length
        const titleLengthValidation = validateNoteTitleLength(title);
        if (!titleLengthValidation.valid) {
          return {
            success: false,
            error: titleLengthValidation.error || "Title too long",
          };
        }

        const { error } = await supabase
          .from("notes")
          .update({ title: title.trim(), updated_at: new Date().toISOString() })
          .eq("id", noteId)
          .eq("author", userId);

        if (error) {
          return { success: false, error: error.message };
        }

        return { success: true };
      }

      case "updatePin": {
        const { noteId, isPinned } = params;

        const { error } = await supabase
          .from("notes")
          .update({ is_pinned: isPinned, updated_at: new Date().toISOString() })
          .eq("id", noteId)
          .eq("author", userId);

        if (error) {
          return { success: false, error: error.message };
        }

        return { success: true };
      }

      case "updatePrivacy": {
        const { noteId, isPrivate } = params;

        const { error } = await supabase
          .from("notes")
          .update({
            is_private: isPrivate,
            updated_at: new Date().toISOString(),
          })
          .eq("id", noteId)
          .eq("author", userId);

        if (error) {
          return { success: false, error: error.message };
        }

        return { success: true };
      }

      case "updateCollapsed": {
        const { noteId, isCollapsed } = params;

        const { error } = await supabase
          .from("notes")
          .update({
            is_collapsed: isCollapsed,
            updated_at: new Date().toISOString(),
          })
          .eq("id", noteId)
          .eq("author", userId);

        if (error) {
          return { success: false, error: error.message };
        }

        return { success: true };
      }

      case "updateOrder": {
        const { noteId, order } = params;

        // Validate order
        if (typeof order !== "number" || order < 0) {
          return {
            success: false,
            error: "Invalid order: Order must be a non-negative number",
          };
        }

        const { error } = await supabase
          .from("notes")
          .update({ order, updated_at: new Date().toISOString() })
          .eq("id", noteId)
          .eq("author", userId);

        if (error) {
          return { success: false, error: error.message };
        }

        return { success: true };
      }

      case "delete": {
        const { noteId } = params;

        // Soft delete → the note goes to Trash (restorable for a window) instead
        // of being destroyed. Permanent removal is a separate action
        // (permanentlyDeleteNote / Empty trash).
        const { error } = await supabase
          .from("notes")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", noteId)
          .eq("author", userId);

        if (error) {
          return { success: false, error: error.message };
        }

        return { success: true };
      }

      case "getAll": {
        const { data, error } = await supabase
          .from("notes")
          .select("*")
          .eq("author", userId)
          .is("deleted_at", null)
          .order("is_pinned", { ascending: false })
          .order("order", { ascending: true })
          .order("created_at", { ascending: false });

        if (error) {
          return { success: false, error: error.message };
        }

        const notes = data.map(supabaseToCombi);
        return { success: true, notes };
      }

      case "batchUpdateOrders": {
        const { updates } = params;

        // Validate all orders first
        const invalidOrder = updates.find(
          (u) => typeof u.order !== "number" || u.order < 0,
        );

        if (invalidOrder) {
          return {
            success: false,
            error: "Invalid order value in batch update",
          };
        }

        const updatePromises = updates.map(({ id, order }) =>
          supabase
            .from("notes")
            .update({ order, updated_at: new Date().toISOString() })
            .eq("id", id)
            .eq("author", userId),
        );

        const results = await Promise.allSettled(updatePromises);
        const failures = results.filter(
          (result) => result.status === "rejected",
        );

        if (failures.length > 0) {
          return {
            success: false,
            error: `${failures.length} order updates failed`,
          };
        }

        return { success: true };
      }

      default:
        return { success: false, error: "Unknown operation" };
    }
  } catch (error) {
    console.error(`❌ Supabase operation ${operation} failed:`, error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Failed to ${operation}: ${errorMessage}` };
  }
}

// ===========================
// MAIN EXPORTED FUNCTION
// ===========================
// Cheap change check for the visible poll: returns the per-user Redis revision
// (one GET), so the client only does a full note fetch when it actually changed.
export async function fetchNotesRevision(userId: string): Promise<number> {
  if (!userId) return 0;
  try {
    return await getNotesRevision(userId);
  } catch {
    return 0;
  }
}

export async function noteOperation(
  storage: "redis" | "supabase",
  params: NoteOperationParams,
): Promise<{
  success: boolean;
  notes?: RedisNote[];
  note?: any;
  version?: number;
  conflicted?: boolean;
  deletedNote?: RedisNote;
  error?: string;
}> {
  if (storage === "redis") {
    if (await isBotRequest(params.operation)) return { success: true };
    return guestNoteOperation(params) as any;
  } else {
    return handleSupabaseOperation(params) as any;
  }
}
