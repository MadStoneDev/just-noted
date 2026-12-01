// Notebook writes, shared by the server actions (cookie session,
// src/app/actions/notebookActions.ts) and the mobile API (bearer token,
// src/app/api/v1/notebooks). One copy of the rules: the plan's notebook cap,
// name / description / goal validation and the 2-level nesting limit
// (docs/mobile/PLAN.md §3, milestone d).
//
// Each function takes `auth` (see lib/notes-service.ts): it resolves the
// caller's Supabase client and user id, or throws "User not authenticated",
// so every result and error message is the same as before the move.
//
// Results carry two extra flags the API maps to statuses (lib/api/v1.ts
// statusFor): `invalid` (the input is wrong: 400, don't retry) and `limit`
// (a plan limit was reached: 403, with `max`). The web ignores them.
//
// Not a "use server" file: these must never be callable from the browser
// directly with an arbitrary `auth`.

import {
  Notebook,
  NotebookRow,
  NotebookGoal,
  CreateNotebookInput,
  UpdateNotebookInput,
  notebookRowToNotebook,
} from "@/types/notebook";
import { getUserTier } from "@/lib/subscription";
import { PLANS } from "@/lib/plans";
import { DEFAULT_COVER_TYPE, DEFAULT_COVER_VALUE } from "@/lib/notebook-covers";
import { validateNotebookName } from "@/utils/validation";
import type { NoteAuth } from "@/lib/notes-service";

export type NotebookResult = {
  success: boolean;
  notebook?: Notebook;
  error?: string;
  /** The input is invalid (400). */
  invalid?: boolean;
  /** A plan limit was reached (403): which one, and the plan's maximum. */
  limit?: "notebooks";
  max?: number;
};

// Mirror the DB CHECK constraints so the UI gets a friendly error instead of a
// raw constraint violation (see migration 20261001d).
function validateDescription(d: string | null | undefined): { valid: boolean; error?: string } {
  if (d && d.length > 280) return { valid: false, error: "Description must be 280 characters or fewer." };
  return { valid: true };
}
function validateGoal(goal: NotebookGoal | undefined): { valid: boolean; error?: string } {
  if (goal === undefined || goal === null) return { valid: true };
  if ((goal.type === "daily" || goal.type === "total") && typeof goal.target === "number" && goal.target > 0) {
    return { valid: true };
  }
  return { valid: false, error: "A goal needs a positive target." };
}

const invalid = (error: string): NotebookResult => ({ success: false, error, invalid: true });

/** The cap message the web shows; also returned by the API with `limit`/`max`. */
export function notebookLimitMessage(limit: number): string {
  return `You've reached the maximum of ${limit} notebooks. Upgrade to Scribe for unlimited notebooks.`;
}

export async function createNotebook(auth: NoteAuth, input: CreateNotebookInput): Promise<NotebookResult> {
  try {
    const { supabase, userId } = await auth();

    // Check notebook limit
    const { count, error: countError } = await supabase
      .from("notebooks")
      .select("*", { count: "exact", head: true })
      .eq("owner", userId);

    if (countError) {
      console.error("Failed to count notebooks:", countError);
      return { success: false, error: `Database error: ${countError.message}` };
    }

    const currentCount = count || 0;

    // Check user's subscription tier for notebook limit (single plan config).
    const tier = await getUserTier(supabase, userId);
    const limit = PLANS[tier].limits.maxNotebooks;

    // limit < 0 means unlimited (Scribe); only enforce a finite cap.
    if (limit >= 0 && currentCount >= limit) {
      return { success: false, error: notebookLimitMessage(limit), limit: "notebooks", max: limit };
    }

    // Get the next display order
    const { data: maxOrderData } = await supabase
      .from("notebooks")
      .select("display_order")
      .eq("owner", userId)
      .order("display_order", { ascending: false })
      .limit(1)
      .single();

    const nextOrder = (maxOrderData?.display_order ?? -1) + 1;

    // Validate notebook name
    const nameValidation = validateNotebookName(input.name);
    if (!nameValidation.valid) return invalid(nameValidation.error || "Invalid notebook name");
    const name = input.name!.trim();

    const coverType = input.coverType || DEFAULT_COVER_TYPE;
    const coverValue = input.coverValue || DEFAULT_COVER_VALUE;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const insertData: Record<string, any> = {
      owner: userId,
      name,
      cover_type: coverType,
      cover_value: coverValue,
      display_order: nextOrder,
      sort_index: nextOrder,
    };

    // New model (optional — the new create sheet supplies these; defaults in the DB).
    if (input.colour !== undefined) insertData.colour = input.colour;
    if (input.cover !== undefined) insertData.cover = input.cover;
    if (input.description !== undefined) {
      const d = validateDescription(input.description);
      if (!d.valid) return invalid(d.error!);
      insertData.description = input.description || null;
    }
    if (input.goal !== undefined) {
      const g = validateGoal(input.goal);
      if (!g.valid) return invalid(g.error!);
      insertData.goal = input.goal;
    }
    if (input.isPrivate !== undefined) insertData.is_private = input.isPrivate;

    // Validate parentId if provided (enforce max depth of 2)
    if (input.parentId) {
      const { data: parentNb, error: parentErr } = await supabase
        .from("notebooks")
        .select("id, parent_id")
        .eq("id", input.parentId)
        .eq("owner", userId)
        .single();

      if (parentErr || !parentNb) return invalid("Parent notebook not found");
      if (parentNb.parent_id) return invalid("Cannot nest more than 2 levels deep");
      insertData.parent_id = input.parentId;
    }

    const { data, error } = await supabase.from("notebooks").insert(insertData).select().single();

    if (error) {
      console.error("Failed to create notebook:", error);
      return { success: false, error: `Database error: ${error.message}` };
    }

    return { success: true, notebook: notebookRowToNotebook(data as NotebookRow) };
  } catch (error) {
    console.error("Failed to create notebook:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Failed to create notebook: ${errorMessage}` };
  }
}

export async function updateNotebook(
  auth: NoteAuth,
  id: string,
  updates: UpdateNotebookInput,
): Promise<NotebookResult> {
  try {
    const { supabase, userId } = await auth();

    // Build update object
    const updateData: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (updates.name !== undefined) {
      const nameValidation = validateNotebookName(updates.name);
      if (!nameValidation.valid) return invalid(nameValidation.error || "Invalid notebook name");
      updateData.name = updates.name.trim();
    }

    if (updates.coverType !== undefined) updateData.cover_type = updates.coverType;
    if (updates.coverValue !== undefined) updateData.cover_value = updates.coverValue;
    if (updates.displayOrder !== undefined) updateData.display_order = updates.displayOrder;
    if (updates.wordGoal !== undefined) updateData.word_goal = updates.wordGoal;
    if (updates.isHidden !== undefined) updateData.is_hidden = updates.isHidden;
    if (updates.showHiddenChildren !== undefined) updateData.show_hidden_children = updates.showHiddenChildren;

    // New model
    if (updates.colour !== undefined) updateData.colour = updates.colour;
    if (updates.cover !== undefined) updateData.cover = updates.cover;
    if (updates.description !== undefined) {
      const d = validateDescription(updates.description);
      if (!d.valid) return invalid(d.error!);
      updateData.description = updates.description || null;
    }
    if (updates.goal !== undefined) {
      const g = validateGoal(updates.goal);
      if (!g.valid) return invalid(g.error!);
      updateData.goal = updates.goal;
    }
    if (updates.isPrivate !== undefined) updateData.is_private = updates.isPrivate;
    if (updates.isPublished !== undefined) updateData.is_published = updates.isPublished;
    if (updates.sortIndex !== undefined) updateData.sort_index = updates.sortIndex;

    if (updates.parentId !== undefined) {
      if (updates.parentId === null) {
        updateData.parent_id = null;
      } else {
        if (updates.parentId === id) return invalid("A notebook cannot be its own parent");
        const { data: parentNb, error: parentErr } = await supabase
          .from("notebooks")
          .select("id, parent_id")
          .eq("id", updates.parentId)
          .eq("owner", userId)
          .single();
        if (parentErr || !parentNb) return invalid("Parent notebook not found");
        if (parentNb.parent_id) return invalid("Cannot nest more than 2 levels deep");
        // Prevent circular: ensure this notebook has no children that would become depth 3
        const { count: childCount } = await supabase
          .from("notebooks")
          .select("*", { count: "exact", head: true })
          .eq("parent_id", id)
          .eq("owner", userId);
        if ((childCount || 0) > 0) return invalid("Cannot nest a notebook that has children");
        updateData.parent_id = updates.parentId;
      }
    }

    const { data, error } = await supabase
      .from("notebooks")
      .update(updateData)
      .eq("id", id)
      .eq("owner", userId)
      .select()
      .single();

    if (error) {
      // .single() on no matching row: the notebook is gone (or not ours).
      if (error.code === "PGRST116") return { success: false, error: "Notebook not found" };
      console.error("Failed to update notebook:", error);
      return { success: false, error: `Database error: ${error.message}` };
    }

    return { success: true, notebook: notebookRowToNotebook(data as NotebookRow) };
  } catch (error) {
    console.error("Failed to update notebook:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Failed to update notebook: ${errorMessage}` };
  }
}

export async function deleteNotebook(auth: NoteAuth, id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, userId } = await auth();

    // Notes with this notebook_id will be set to NULL via ON DELETE SET NULL
    const { error } = await supabase.from("notebooks").delete().eq("id", id).eq("owner", userId);

    if (error) {
      console.error("Failed to delete notebook:", error);
      return { success: false, error: `Database error: ${error.message}` };
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to delete notebook:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Failed to delete notebook: ${errorMessage}` };
  }
}

export async function assignNoteToNotebook(
  auth: NoteAuth,
  noteId: string,
  notebookId: string | null,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, userId } = await auth();

    // If assigning to a notebook, verify the user owns it
    if (notebookId) {
      const { data: notebook, error: notebookError } = await supabase
        .from("notebooks")
        .select("id")
        .eq("id", notebookId)
        .eq("owner", userId)
        .single();

      if (notebookError || !notebook) {
        return { success: false, error: "Notebook not found or access denied" };
      }
    }

    const { error } = await supabase
      .from("notes")
      .update({
        notebook_id: notebookId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", noteId)
      .eq("author", userId);

    if (error) {
      console.error("Failed to assign note to notebook:", error);
      return { success: false, error: `Database error: ${error.message}` };
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to assign note to notebook:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Failed to assign note to notebook: ${errorMessage}` };
  }
}

/** How many notebooks (sections included) the caller owns, for the cap. */
export async function countNotebooks(auth: NoteAuth): Promise<number | null> {
  try {
    const { supabase, userId } = await auth();
    const { count, error } = await supabase
      .from("notebooks")
      .select("*", { count: "exact", head: true })
      .eq("owner", userId);
    return error ? null : count || 0;
  } catch {
    return null;
  }
}
