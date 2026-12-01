"use server";

import { createClient } from "@/utils/supabase/server";
import * as versionService from "@/lib/versions-service";
import type { VersionReason } from "@/lib/versions-service";

async function getAuthenticatedUser() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) throw new Error("Not authenticated");
  return { supabase, userId: data.user.id };
}

// The bodies live in lib/versions-service.ts, shared with the mobile API
// (/api/v1/notes/:id/versions). Each action passes the cookie session as `auth`.
export async function saveVersion(
  noteId: string,
  title: string,
  content: string,
  contentFormat: string = "markdown",
  reason: VersionReason = "autosave",
  noteVersion?: number,
) {
  return versionService.saveVersion(getAuthenticatedUser, noteId, title, content, contentFormat, reason, noteVersion);
}

export async function getVersions(
  noteId: string,
  range?: { from?: string | null; to?: string | null },
) {
  const r = await versionService.getVersions(getAuthenticatedUser, noteId, range);
  return { success: r.success, versions: r.versions, canFilter: r.canFilter };
}
