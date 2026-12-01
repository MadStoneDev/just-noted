"use server";

import { createClient } from "@/utils/supabase/server";
import {
  Notebook,
  NotebookRow,
  CreateNotebookInput,
  UpdateNotebookInput,
  notebookRowToNotebook,
} from "@/types/notebook";
import * as notebookService from "@/lib/notebooks-service";

// ===========================
// AUTHENTICATION HELPER
// ===========================
async function getAuthenticatedUser() {
  const supabase = await createClient();
  const { data: authData, error } = await supabase.auth.getUser();

  if (error || !authData.user?.id) {
    throw new Error("User not authenticated");
  }

  return { supabase, userId: authData.user.id };
}

// ===========================
// NOTEBOOK OPERATIONS
// ===========================

export async function getNotebooks(): Promise<{
  success: boolean;
  notebooks?: Notebook[];
  error?: string;
}> {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    const { data, error } = await supabase
      .from("notebooks")
      .select("*")
      .eq("owner", userId)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Failed to fetch notebooks:", error);
      return {
        success: false,
        error: `Database error: ${error.message}`,
      };
    }

    const notebooks = (data as NotebookRow[]).map(notebookRowToNotebook);

    return { success: true, notebooks };
  } catch (error) {
    console.error("Failed to get notebooks:", error);
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to retrieve notebooks: ${errorMessage}`,
    };
  }
}

// The create/update/delete/assign bodies live in lib/notebooks-service.ts,
// shared with the mobile API (/api/v1/notebooks). Each action passes the
// cookie session as `auth`.
export async function createNotebook(input: CreateNotebookInput): Promise<{
  success: boolean;
  notebook?: Notebook;
  error?: string;
}> {
  return notebookService.createNotebook(getAuthenticatedUser, input);
}

export async function updateNotebook(
  id: string,
  updates: UpdateNotebookInput,
): Promise<{
  success: boolean;
  notebook?: Notebook;
  error?: string;
}> {
  return notebookService.updateNotebook(getAuthenticatedUser, id, updates);
}

export async function deleteNotebook(id: string): Promise<{
  success: boolean;
  error?: string;
}> {
  return notebookService.deleteNotebook(getAuthenticatedUser, id);
}

export async function reorderNotebooks(
  updates: { id: string; order: number }[],
): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    const updatePromises = updates.map(({ id, order }) =>
      supabase
        .from("notebooks")
        .update({
          display_order: order,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("owner", userId),
    );

    const results = await Promise.allSettled(updatePromises);

    const failures = results.filter((result) => result.status === "rejected");

    if (failures.length > 0) {
      console.error("Some order updates failed:", failures);
      return {
        success: false,
        error: `${failures.length} order updates failed`,
      };
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to reorder notebooks:", error);
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to reorder notebooks: ${errorMessage}`,
    };
  }
}

// ===========================
// NOTE-NOTEBOOK ASSIGNMENT
// ===========================

export async function assignNoteToNotebook(
  noteId: string,
  notebookId: string | null,
): Promise<{
  success: boolean;
  error?: string;
}> {
  return notebookService.assignNoteToNotebook(getAuthenticatedUser, noteId, notebookId);
}

// ===========================
// BULK NOTE ASSIGNMENT
// ===========================

export async function bulkAssignNotesToNotebook(
  noteIds: string[],
  notebookId: string | null,
): Promise<{
  success: boolean;
  updatedCount?: number;
  error?: string;
}> {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    // If assigning to a notebook, verify the user owns it
    if (notebookId) {
      const { data: notebook, error: notebookError } = await supabase
        .from("notebooks")
        .select("id")
        .eq("id", notebookId)
        .eq("owner", userId)
        .single();

      if (notebookError || !notebook) {
        return {
          success: false,
          error: "Notebook not found or access denied",
        };
      }
    }

    // Update all notes
    const { data, error } = await supabase
      .from("notes")
      .update({
        notebook_id: notebookId,
        updated_at: new Date().toISOString(),
      })
      .eq("author", userId)
      .in("id", noteIds)
      .select("id");

    if (error) {
      console.error("Failed to bulk assign notes:", error);
      return {
        success: false,
        error: `Database error: ${error.message}`,
      };
    }

    return {
      success: true,
      updatedCount: data?.length || 0,
    };
  } catch (error) {
    console.error("Failed to bulk assign notes:", error);
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to assign notes: ${errorMessage}`,
    };
  }
}

// ===========================
// NOTEBOOK STATS
// ===========================

export async function getNotebookNoteCounts(): Promise<{
  success: boolean;
  counts?: Record<string, number>;
  looseCount?: number;
  error?: string;
}> {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    // Get all notes with their notebook_id
    const { data, error } = await supabase
      .from("notes")
      .select("notebook_id")
      .eq("author", userId);

    if (error) {
      console.error("Failed to get note counts:", error);
      return {
        success: false,
        error: `Database error: ${error.message}`,
      };
    }

    // Count notes per notebook
    const counts: Record<string, number> = {};
    let looseCount = 0;

    for (const note of data) {
      if (note.notebook_id) {
        counts[note.notebook_id] = (counts[note.notebook_id] || 0) + 1;
      } else {
        looseCount++;
      }
    }

    return { success: true, counts, looseCount };
  } catch (error) {
    console.error("Failed to get notebook note counts:", error);
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to get counts: ${errorMessage}`,
    };
  }
}
