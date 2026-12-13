"use server";

import { dropCollabDocIfNotCollaborative, touchCollabDoc } from "@/lib/collab-lifecycle";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient, createServiceRoleClient } from "@/utils/supabase/server";
import { noteIsTrashed } from "@/lib/note-trash";
import { getCollabAllowance, ownerCanCollaborate, resolvePlanTier, getLimits, type SubscriptionRow } from "@/lib/subscription";
import { wouldBlankNonEmpty } from "@/lib/collab-guard";
import { snapshotIfMajorShrink } from "@/lib/note-snapshot";
import { notifyShareAdded, notifyNoteEdited } from "@/utils/notifications/create";
import { joinViaEditLink } from "@/lib/share-join";

// ===========================
// TYPES
// ===========================

type SharingOperationParams =
  | {
      operation: "share";
      noteId: string;
      isPublic: boolean;
      username?: string | null;
      currentUserId: string;
      storage: "redis" | "supabase";
      isAnonymous?: boolean;
      password?: string | null;
      expiresAt?: string | null;
      // Link permission level (design surface 04): 'off' | 'view' | 'edit' | 'published'.
      linkPermission?: "off" | "view" | "edit" | "published";
      // Role for a person added by username/email: 'view' | 'edit'.
      role?: "view" | "edit";
    }
  | { operation: "getUsers"; noteId: string; currentUserId: string }
  | {
      operation: "getByShortcode";
      shortcode: string;
      currentUsername: string | null;
      password?: string | null;
    }
  | {
      operation: "removeUser";
      noteId: string;
      username: string;
      currentUserId: string;
    }
  | { operation: "stopSharing"; noteId: string; currentUserId: string }
  | { operation: "getSharedVersions"; shortcode: string }
  | {
      operation: "saveSharedNote";
      shortcode: string;
      /** Only when the collaborator renamed it: absent keeps the note's title (a body edit never puts back an old one). */
      title?: string;
      content: string;
      contentFormat?: string;
      currentUserId: string;
    };

interface NormalizedNote {
  id: string;
  title: string;
  content: string;
  author: string;
  is_private: boolean;
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
}

// ===========================
// UTILITIES
// ===========================

import bcrypt from "bcryptjs";

async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

function generateShortcode(length = 9): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const randomArray = new Uint8Array(length);
  crypto.getRandomValues(randomArray);

  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars.charAt(randomArray[i] % chars.length);
  }
  return result;
}

// ===========================
// NOTE VERIFICATION HELPERS
// ===========================

async function verifySupabaseNoteOwnership(
  supabase: Awaited<ReturnType<typeof createClient>>,
  noteId: string,
  currentUserId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("notes")
    .select("id")
    .eq("id", noteId)
    .eq("author", currentUserId)
    .single();

  return !!data;
}

async function verifyRedisNoteOwnership(
  noteId: string,
  currentUserId: string,
): Promise<boolean> {
  try {
    // Reads the per-note hash (falling back to a legacy array key). A plain GET
    // here would fail with WRONGTYPE on every hash-migrated user.
    const { readAllNotes } = await import("@/utils/redis/note-store");
    const notesData = await readAllNotes(currentUserId);
    return notesData.some((note) => note?.id === noteId);
  } catch (error) {
    console.error("Redis note verification failed:", error);
    return false;
  }
}

// ===========================
// NOTE FETCHING HELPERS
// ===========================

async function fetchSupabaseNote(
  supabase: Awaited<ReturnType<typeof createClient>>,
  noteId: string,
): Promise<{ success: boolean; note?: NormalizedNote; error?: string }> {
  const { data, error } = await supabase
    .from("notes")
    .select(
      "id, title, content, content_format, goal, goal_type, author, is_private, is_pinned, created_at, updated_at",
    )
    .eq("id", noteId)
    .single();

  if (error || !data) {
    return { success: false, error: "Note not found in database" };
  }

  return { success: true, note: data as NormalizedNote };
}

async function fetchRedisNote(
  noteId: string,
  noteOwnerId: string,
): Promise<{ success: boolean; note?: NormalizedNote; error?: string }> {
  try {
    const { readAllNotes } = await import("@/utils/redis/note-store");
    const notesData = await readAllNotes(noteOwnerId);
    const redisNote: any = notesData.find((n) => n?.id === noteId);

    if (!redisNote) {
      return { success: false, error: "Note not found in local storage" };
    }

    // Normalize to match Supabase format
    const normalizedNote: NormalizedNote = {
      id: redisNote.id,
      title: redisNote.title || "Untitled",
      content: redisNote.content || "",
      author: noteOwnerId,
      is_private: redisNote.isPrivate || false,
      is_pinned: redisNote.pinned || false,
      created_at:
        typeof redisNote.createdAt === "number"
          ? new Date(redisNote.createdAt).toISOString()
          : new Date().toISOString(),
      updated_at:
        typeof redisNote.updatedAt === "number"
          ? new Date(redisNote.updatedAt).toISOString()
          : new Date().toISOString(),
    };

    return { success: true, note: normalizedNote };
  } catch (error) {
    console.error("Redis note fetch failed:", error);
    return {
      success: false,
      error: "Failed to retrieve note from local storage",
    };
  }
}

async function fetchAuthorInfo(
  supabase: Awaited<ReturnType<typeof createClient>>,
  authorId: string,
): Promise<{ username: string; avatar_url: string | null }> {
  const { data } = await supabase
    .from("authors")
    .select("username, avatar_url")
    .eq("id", authorId)
    .single();

  return data || { username: "Unknown", avatar_url: null };
}

// ===========================
// MAIN OPERATIONS
// ===========================

export async function sharingOperation(params: SharingOperationParams) {
  const supabase = await createClient();
  const { operation } = params;

  // Get authenticated user — more reliable than client-passed userId
  const { data: { user: authUser } } = await supabase.auth.getUser();
  const authenticatedUserId = authUser?.id || null;

  // Security: an authenticated session always wins. The client-supplied
  // `currentUserId` is only trusted for the anonymous (Redis) tier, whose users
  // legitimately have no session and whose LocalStorage token *is* their
  // identity. Never let an unauthenticated caller act on a Supabase-backed share
  // by passing someone else's user id.
  const resolveOwnerId = (
    currentUserId: string | null | undefined,
    storage: "redis" | "supabase",
  ): string | null => {
    if (authenticatedUserId) return authenticatedUserId;
    return storage === "redis" ? currentUserId ?? null : null;
  };

  try {
    switch (operation) {
      case "share": {
        const {
          noteId,
          isPublic,
          username = null,
          currentUserId,
          storage = "supabase",
          isAnonymous = false,
          // undefined: keep the link's current password; null or "": remove
          // it; text: set it. (A default of null here used to make every
          // link save without a newly typed password remove the old one.)
          password,
          expiresAt = null,
          linkPermission,
        } = params;

        // Link permission level (design surface 04). When provided it is
        // authoritative; is_public stays in sync for backward compatibility.
        // 'edit'/'published' plumb through here but the edit write path and the
        // public listing are enforced elsewhere.
        const resolvedPermission: string =
          (linkPermission as string | undefined) ?? (isPublic ? "view" : "off");
        const resolvedPublic =
          linkPermission !== undefined ? resolvedPermission !== "off" : isPublic;

        // Use server-side auth for ownership — more reliable than client-passed ID.
        // For Supabase-backed notes a real session is required; the anonymous
        // Redis tier falls back to the client's LocalStorage token.
        const ownerId = resolveOwnerId(currentUserId, storage);

        if (!ownerId) {
          return {
            success: false,
            error: "You must be signed in to share this note",
          };
        }

        const noteExists =
          storage === "supabase"
            ? await verifySupabaseNoteOwnership(supabase, noteId, ownerId)
            : await verifyRedisNoteOwnership(noteId, ownerId);

        if (!noteExists) {
          return {
            success: false,
            error: "Note not found or you don't have permission to share it",
          };
        }

        // Collaboration is a paid capability. A "Can edit" link, or adding a
        // person as an editor, both require it — enforced server-side.
        const wantsEditLink = resolvedPermission === "edit";
        const wantsEditor = username && params.role === "edit";
        if (wantsEditLink || wantsEditor) {
          const { canCollaborate, maxCollaborators } = await getCollabAllowance(supabase, ownerId);
          if (!canCollaborate) {
            return { success: false, error: "UPGRADE_REQUIRED", reason: "collaborate" } as any;
          }
          // Cap the number of named editors on this note (maxCollaborators, -1 = ∞).
          if (wantsEditor && maxCollaborators >= 0) {
            const svc2 = createServiceRoleClient();
            const { data: shareRow } = await svc2
              .from("shared_notes")
              .select("id")
              .eq("note_id", noteId)
              .eq("note_owner_id", ownerId)
              .maybeSingle();
            if (shareRow) {
              const { data: editorRows } = await svc2
                .from("shared_notes_readers")
                .select("reader_username, role")
                .eq("shared_note", (shareRow as any).id);
              const editors = (editorRows || []).filter((r: any) => r.role === "edit");
              const already = editors.some((r: any) => r.reader_username?.toLowerCase() === username!.trim().toLowerCase());
              if (!already && editors.length >= maxCollaborators) {
                return { success: false, error: "COLLAB_LIMIT", reason: "maxCollaborators", limit: maxCollaborators } as any;
              }
            }
          }
        }

        // Check existing shares
        const { data: existingShares } = await supabase
          .from("shared_notes")
          .select("id, shortcode")
          .eq("note_id", noteId)
          .eq("note_owner_id", ownerId);

        let shortcode: string;
        let shareId: string;

        if (!existingShares || existingShares.length === 0) {
          // Create new share
          shortcode = generateShortcode();

          const passwordHash = password ? await hashPassword(password) : null;

          const { data: newShare, error: insertError } = await supabase
            .from("shared_notes")
            .insert({
              note_id: noteId,
              note_owner_id: ownerId,
              shortcode,
              is_public: resolvedPublic,
              storage,
              is_anonymous: isAnonymous,
              password_hash: passwordHash,
              expires_at: expiresAt,
              link_permission: resolvedPermission,
            } as any)
            .select("id")
            .single();

          if (insertError || !newShare) {
            return {
              success: false,
              error: `Failed to create share: ${
                insertError?.message || "Unknown error"
              }`,
            };
          }

          shareId = newShare.id;
        } else {
          // Update existing share
          const existingShare = existingShares[0];
          shortcode = existingShare.shortcode;
          shareId = existingShare.id;

          // Only rewrite link settings when this call is a link save (no
          // username). Adding a named reader must not silently flip the link
          // state — that path falls straight through to the reader insert.
          if (!username) {
            const updateData: Record<string, any> = {
              is_public: resolvedPublic,
              is_anonymous: isAnonymous,
              expires_at: expiresAt,
              link_permission: resolvedPermission,
              updated_at: new Date().toISOString(),
            };
            if (password !== undefined) {
              updateData.password_hash = password
                ? await hashPassword(password)
                : null;
            }

            const { error: updateError } = await supabase
              .from("shared_notes")
              .update(updateData)
              .eq("id", shareId)
              .eq("note_owner_id", ownerId);

            if (updateError) {
              return { success: false, error: "Failed to update share" };
            }
          }
        }

        // Handle specific user sharing. `authors` and `shared_notes_readers`
        // are intentionally not cross-user readable/writable under RLS, so the
        // username lookup and reader insert must go through the service-role
        // client (the anon/authenticated client can only see the caller's own
        // author row, which is why this returned "Username not found").
        if (username) {
          const svc = createServiceRoleClient();
          const identifier = username.trim();
          const readerRole = params.role === "edit" ? "edit" : "view";

          // Resolve the person by email (auth.users, via a SECURITY DEFINER
          // function) or by username (authors). auth.users isn't reachable over
          // PostgREST, so email must go through the RPC.
          let readerId: string | null = null;
          let canonicalUsername = identifier;
          if (identifier.includes("@")) {
            const { data: uid } = await (svc.rpc as any)("author_id_by_email", { p_email: identifier });
            readerId = (uid as string) || null;
            if (!readerId) {
              return { success: false, error: "No JustNoted account uses that email" };
            }
            const { data: a } = await svc.from("authors").select("username").eq("id", readerId).maybeSingle();
            canonicalUsername = (a as any)?.username || identifier;
          } else {
            const { data: userData } = await svc
              .from("authors")
              .select("id, username")
              .ilike("username", identifier)
              .maybeSingle();
            if (!userData) {
              return { success: false, error: "No account with that username" };
            }
            readerId = (userData as any).id;
            canonicalUsername = (userData as any).username;
          }

          // Already has access? Just update their role.
          const { data: existingReaders } = await svc
            .from("shared_notes_readers")
            .select("id")
            .eq("shared_note", shareId)
            .eq("reader_id", readerId)
            .maybeSingle();

          if (existingReaders) {
            await svc
              .from("shared_notes_readers")
              .update({ role: readerRole } as any)
              .eq("id", (existingReaders as any).id);
            // Edit → view for the last editor: the note stops being collaborative.
            if (storage === "supabase") await dropCollabDocIfNotCollaborative(noteId);
            return { success: true, shortcode, message: "Access updated" };
          }

          // Add reader — store the canonical username so access checks in
          // getByShortcode (which compare against authors.username) line up.
          const { error: insertReaderError } = await svc
            .from("shared_notes_readers")
            .insert({
              shared_note: shareId,
              reader_username: canonicalUsername,
              reader_id: readerId,
              role: readerRole,
            } as any);

          if (insertReaderError) {
            return { success: false, error: "Failed to share with user" };
          }
          if (readerId) void notifyShareAdded(shareId, readerId);
        }

        // No revalidatePath here: the share sheet refetches its own state, and
        // refreshing "/" mid-session can remount the shell into the error
        // boundary (same failure the avatar save hit).
        // A link turned off / down to view with no editors left: the note stops
        // being collaborative, and its Yjs doc goes (lib/collab-lifecycle.ts).
        if (storage === "supabase") await dropCollabDocIfNotCollaborative(noteId);
        return { success: true, shortcode };
      }

      case "getUsers": {
        const { noteId, currentUserId } = params;

        // The owner's collaboration allowance — the sheet uses it to gate the
        // "Can edit" options in the UI (also enforced server-side on save).
        const allowance = authenticatedUserId
          ? await getCollabAllowance(supabase, authenticatedUserId)
          : { canCollaborate: false, maxCollaborators: 0 };

        let getUsersQuery = supabase
          .from("shared_notes")
          .select("id, shortcode, is_public, storage, is_anonymous, password_hash, expires_at, view_count, link_permission")
          .eq("note_id", noteId)
          .eq("note_owner_id", authenticatedUserId || currentUserId);
        // Without a session, only the anonymous (Redis) tier may be managed via
        // the client token — never a Supabase-backed share.
        if (!authenticatedUserId) getUsersQuery = getUsersQuery.eq("storage", "redis");
        const { data: shareData } = await getUsersQuery.single();

        if (!shareData) {
          return {
            success: true,
            isPublic: false,
            shortcode: null,
            storage: "supabase",
            users: [],
            isAnonymous: false,
            hasPassword: false,
            expiresAt: null,
            viewCount: 0,
            linkPermission: "off",
            canCollaborate: allowance.canCollaborate,
            maxCollaborators: allowance.maxCollaborators,
          };
        }

        const { data: readersData } = await supabase
          .from("shared_notes_readers")
          .select("reader_username, role")
          .eq("shared_note", shareData.id);

        const users =
          readersData?.map((reader: any) => ({
            username: reader.reader_username,
            role: reader.role || "view",
          })) || [];

        return {
          success: true,
          isPublic: (shareData as any).is_public,
          shortcode: (shareData as any).shortcode,
          storage: (shareData as any).storage || "supabase",
          users,
          isAnonymous: (shareData as any).is_anonymous || false,
          hasPassword: !!(shareData as any).password_hash,
          expiresAt: (shareData as any).expires_at,
          viewCount: (shareData as any).view_count || 0,
          linkPermission: (shareData as any).link_permission || ((shareData as any).is_public ? "view" : "off"),
          canCollaborate: allowance.canCollaborate,
          maxCollaborators: allowance.maxCollaborators,
        };
      }

      case "getSharedVersions": {
        const { shortcode } = params;
        const svc = createServiceRoleClient();
        const { data: share } = await svc
          .from("shared_notes")
          .select("id, note_id, note_owner_id, is_public, is_anonymous, expires_at, storage")
          .eq("shortcode", shortcode)
          .single();
        if (!share) return { success: false, error: "Shared note not found", versions: [] };
        if ((share as any).expires_at && new Date((share as any).expires_at) < new Date()) {
          return { success: false, error: "This shared link has expired", versions: [] };
        }
        // Access: public links are open; private shares require the viewer to be
        // a reader. (Version content is only exposed to people who can see it.)
        if (!(share as any).is_public) {
          if (!authenticatedUserId) return { success: false, error: "No access", versions: [] };
          const { data: reader } = await svc
            .from("shared_notes_readers")
            .select("id")
            .eq("shared_note", (share as any).id)
            .eq("reader_id", authenticatedUserId)
            .maybeSingle();
          if (!reader) return { success: false, error: "No access", versions: [] };
        }
        if ((share as any).storage !== "supabase") return { success: true, versions: [] };

        const { data: rows } = await svc
          .from("note_versions")
          .select("id, author, title, created_at, content")
          .eq("note_id", (share as any).note_id)
          .order("created_at", { ascending: false })
          .limit(30);

        const isAnon = (share as any).is_anonymous;
        const authorIds = Array.from(new Set((rows || []).map((r: any) => r.author).filter(Boolean)));
        const nameById = new Map<string, string>();
        if (!isAnon && authorIds.length) {
          const { data: authors } = await svc.from("authors").select("id, username").in("id", authorIds);
          (authors || []).forEach((a: any) => nameById.set(a.id, a.username || "Someone"));
        }
        const versions = (rows || []).map((r: any) => ({
          id: r.id,
          createdAt: r.created_at,
          author: isAnon ? "Anonymous" : nameById.get(r.author) || "Someone",
          content: r.content || "",
        }));
        return { success: true, versions };
      }

      case "getByShortcode": {
        const { shortcode, password: providedPassword = null } = params;

        // Use service role — viewers aren't the owner, RLS would block
        const viewClient = createServiceRoleClient();
        const { data: shareData, error: shareError } = await viewClient
          .from("shared_notes")
          .select("*")
          .eq("shortcode", shortcode)
          .single();

        if (shareError || !shareData) {
          return { success: false, error: "Shared note not found" };
        }

        // A note in the owner's trash is not reachable via its share link. We
        // gate on the live deleted_at rather than tearing down the share, so
        // access comes back automatically if the owner restores the note (A4).
        if (await noteIsTrashed(viewClient, (shareData as any).note_id, (shareData as any).storage)) {
          return { success: false, error: "Shared note not found" };
        }

        // The note's owner opening their own share link: it is their note,
        // not a share to them (they are no reader of it, so the checks below
        // refused them with "Can't access note"). The client opens it in
        // their own editor instead (0.5.9).
        if (
          authenticatedUserId &&
          (shareData as any).note_owner_id === authenticatedUserId &&
          (shareData.storage || "supabase") === "supabase"
        ) {
          return { success: false, error: "OWN_NOTE", ownNoteId: (shareData as any).note_id as string };
        }

        // Check expiration
        if ((shareData as any).expires_at) {
          const expiresAt = new Date((shareData as any).expires_at);
          if (expiresAt < new Date()) {
            return { success: false, error: "This shared link has expired" };
          }
        }

        // Check password
        if ((shareData as any).password_hash) {
          if (!providedPassword) {
            return {
              success: false,
              error: "PASSWORD_REQUIRED",
              requiresPassword: true,
            };
          }
          const passwordValid = await verifyPassword(
            providedPassword,
            (shareData as any).password_hash,
          );
          if (!passwordValid) {
            return {
              success: false,
              error: "Incorrect password",
              requiresPassword: true,
            };
          }
        }

        // Check access permissions.
        // Public shares are open to anyone with the link. Private (specific-user)
        // shares are gated on the VIEWER'S authenticated identity, derived
        // server-side — never on a client-supplied username, which could be forged.
        if (!shareData.is_public) {
          if (!authenticatedUserId) {
            return {
              success: false,
              error: "You need to sign in to access this shared note",
            };
          }

          const { data: viewerAuthor } = await viewClient
            .from("authors")
            .select("username")
            .eq("id", authenticatedUserId)
            .single();

          const viewerUsername = viewerAuthor?.username;
          if (!viewerUsername) {
            return {
              success: false,
              error: "You don't have access to this note",
            };
          }

          const { data: readerData } = await viewClient
            .from("shared_notes_readers")
            .select("id")
            .eq("shared_note", shareData.id)
            .eq("reader_username", viewerUsername)
            .single();

          if (!readerData) {
            return {
              success: false,
              error: "You don't have access to this note",
            };
          }
        }

        const storage = shareData.storage || "supabase";
        // Use service role to bypass RLS — we've already verified access above.
        const serviceClient = createServiceRoleClient();

        // Fetch the note body and the viewer's per-person role concurrently —
        // they're independent. This also lets the owner-collab check below reuse
        // the owner id from the fetched note instead of re-reading `notes` a
        // third time, as the old ownerCanCollaborate(note_id) path did.
        const [noteResult, viewerRoleRow, savedRow] = await Promise.all([
          storage === "supabase"
            ? fetchSupabaseNote(serviceClient, shareData.note_id)
            : fetchRedisNote(shareData.note_id, shareData.note_owner_id),
          authenticatedUserId
            ? serviceClient
                .from("shared_notes_readers")
                .select("role, pinned, hidden")
                .eq("shared_note", shareData.id)
                .eq("reader_id", authenticatedUserId)
                .maybeSingle()
            : Promise.resolve(
                { data: null } as { data: { role?: string; pinned?: boolean; hidden?: boolean } | null },
              ),
          authenticatedUserId
            ? serviceClient
                .from("saved_shared_notes")
                .select("pinned")
                .eq("user_id", authenticatedUserId)
                .eq("shortcode", shortcode)
                .maybeSingle()
            : Promise.resolve({ data: null } as { data: { pinned?: boolean } | null }),
        ]);

        if (!noteResult.success || !noteResult.note) {
          return { success: false, error: noteResult.error };
        }

        const isAnonymous = (shareData as any).is_anonymous || false;
        const linkPermission: string =
          (shareData as any).link_permission || (shareData.is_public ? "view" : "off");
        // Owner id straight from the fetched note — same value the old
        // ownerCanCollaborate(note_id) re-queried `notes` to derive.
        const ownerId = (noteResult.note as any).author as string;
        // The viewer's own per-person role, if they were added as a reader.
        const readerRow = (viewerRoleRow as any)?.data ?? null;
        const viewerRole: string | null = readerRow?.role ?? null;
        // Per-recipient organization state for THIS viewer, so the open note can
        // offer pin/hide/remove like the sidebar. Granted (reader row) → pin+hide;
        // saved-by-link → pin + remove; otherwise null (owner/anonymous/public).
        const savedData = (savedRow as any)?.data ?? null;
        const recipientOrg: { source: "granted" | "saved"; pinned: boolean; hidden: boolean } | null =
          readerRow
            ? { source: "granted", pinned: !!readerRow.pinned, hidden: !!readerRow.hidden }
            : savedData
              ? { source: "saved", pinned: !!savedData.pinned, hidden: false }
              : null;

        // A signed-in visitor may edit a Supabase-backed note when the link is
        // set to "Can edit", or when they were added as an editor. Anonymous
        // editing is not supported and the Redis tier is view-only. Re-checked
        // on save. Would this viewer edit if the owner's plan allowed it?
        const wouldEdit =
          (linkPermission === "edit" || viewerRole === "edit") &&
          !!authenticatedUserId &&
          storage === "supabase";

        // Two independent follow-ups, run concurrently and both keyed off the
        // owner id we already have:
        //  - the enforce-at-read downgrade gate (editing is only live while the
        //    owner is on a collaboration plan — a lapsed Scribe's note goes
        //    view-only for everyone but the owner), and
        //  - the owner's display name/avatar.
        const [allowance, authorInfo] = await Promise.all([
          wouldEdit
            ? getCollabAllowance(serviceClient, ownerId)
            : Promise.resolve({ canCollaborate: false, maxCollaborators: 0 }),
          isAnonymous
            ? Promise.resolve({ username: "Anonymous", avatar_url: null as string | null })
            : fetchAuthorInfo(serviceClient, ownerId),
        ]);
        const ownerCanCollab = allowance.canCollaborate;
        const canEdit = wouldEdit && ownerCanCollab;

        // A signed-in visitor on a "Can edit" link joins the share list as an
        // editor (lib/share-join.ts), so they edit live like anyone added by
        // the owner. Their list shows it as shared with them from now on.
        let effectiveOrg = recipientOrg;
        if (canEdit && !readerRow && storage === "supabase") {
          const joined = await joinViaEditLink(serviceClient, {
            shareId: shareData.id,
            userId: authenticatedUserId,
            ownerId,
            linkPermission,
            allowance,
          });
          if (joined === "joined") effectiveOrg = { source: "granted", pinned: false, hidden: false };
        }
        // True only when the viewer WOULD have edit access but the owner's plan
        // doesn't include shared editing — so the UI can explain the read-only.
        const editBlockedByOwnerPlan = wouldEdit && !ownerCanCollab;

        // Bump the view count off the critical path: a write round-trip here just
        // delays handing the note back. after() still runs server-side once the
        // response is sent, so the increment persists.
        after(async () => {
          try {
            await viewClient.rpc("increment_view_count", { shortcode_param: shortcode });
          } catch (e) {
            console.error("increment_view_count failed:", e);
          }
        });

        // Never expose the note owner's id to viewers. For the anonymous (Redis)
        // tier this id IS the LocalStorage capability token — leaking it would let
        // any viewer read or destroy all of that owner's notes. Viewers only need
        // the display fields (authorUsername / authorAvatar) resolved above.
        const { author: _ownerId, ...safeNote } =
          noteResult.note as typeof noteResult.note & { author?: string };

        return {
          success: true,
          note: {
            ...safeNote,
            authorUsername: authorInfo.username,
            authorAvatar: isAnonymous ? null : authorInfo.avatar_url,
            content_format: (noteResult.note as any).content_format,
            canEdit,
            editBlockedByOwnerPlan,
            recipientOrg: effectiveOrg,
            shareInfo: {
              shortcode: shareData.shortcode,
              isPublic: shareData.is_public,
              isAnonymous,
              storage: shareData.storage,
              createdAt: shareData.created_at,
              viewCount: shareData.view_count || 0,
              linkPermission,
              canEdit,
            },
          },
        };
      }

      case "saveSharedNote": {
        const { shortcode, title, content, contentFormat } = params;

        // Anonymous editing is not supported — a real session is required.
        if (!authenticatedUserId) {
          return { success: false, error: "You need to sign in to edit this note" };
        }

        const svc = createServiceRoleClient();
        const { data: shareData, error: shareErr } = await svc
          .from("shared_notes")
          .select("id, note_id, storage, link_permission, expires_at")
          .eq("shortcode", shortcode)
          .single();

        if (shareErr || !shareData) {
          return { success: false, error: "Shared note not found" };
        }
        // A trashed note can't be edited through its share link (A4).
        if (await noteIsTrashed(svc, (shareData as any).note_id, (shareData as any).storage)) {
          return { success: false, error: "Shared note not found" };
        }
        // Enforce edit access server-side: either the link allows editing, or
        // this person was added as an editor.
        let mayEdit = (shareData as any).link_permission === "edit";
        if (!mayEdit) {
          const { data: r } = await svc
            .from("shared_notes_readers")
            .select("role")
            .eq("shared_note", (shareData as any).id)
            .eq("reader_id", authenticatedUserId)
            .maybeSingle();
          mayEdit = (r as any)?.role === "edit";
        }
        // Enforce-at-read downgrade gate: an editor can only write while the
        // owner's plan includes collaboration. A lapsed Scribe's editors keep
        // their rows but are view-only until the owner upgrades again.
        if (mayEdit && !(await ownerCanCollaborate(svc, (shareData as any).note_id))) {
          mayEdit = false;
        }
        if (!mayEdit) {
          return { success: false, error: "You don't have edit access to this note" };
        }
        if ((shareData as any).storage && (shareData as any).storage !== "supabase") {
          return { success: false, error: "This note can't be edited here" };
        }
        if ((shareData as any).expires_at && new Date((shareData as any).expires_at) < new Date()) {
          return { success: false, error: "This shared link has expired" };
        }

        // A collaborator's save is a projection of the shared Yjs doc (the CRDT
        // has already merged everyone's edits), so we bump the version rather
        // than CAS — the same content arriving from several participants must
        // not spawn conflicted copies. Only authenticated collaborators reach
        // this path (anonymous editing is rejected above), so there is no guest
        // write to guard against here.
        const noteId = (shareData as any).note_id as string;
        const { data: curRow } = await svc
          .from("notes")
          .select("version, content")
          .eq("id", noteId)
          .maybeSingle();

        // Safety guard: a collaborator's projection must never blank a note that
        // has content — e.g. the editor autosaving before the shared Yjs doc has
        // seeded. Keep the note as-is and report success (nothing to save).
        if (wouldBlankNonEmpty(content, (curRow as any)?.content)) {
          return { success: true };
        }

        // Safety net (lib/content-shrink.ts): a save that removes most of the
        // note first puts the current body in the OWNER's Version history.
        await snapshotIfMajorShrink(svc, noteId, (curRow as any)?.content, content);

        const nextVersion = (((curRow as any)?.version as number) ?? 1) + 1;

        const { error: updateErr } = await svc
          .from("notes")
          .update({
            ...(typeof title === "string" ? { title } : {}),
            content: content ?? "",
            content_format: contentFormat || "markdown",
            version: nextVersion,
            updated_at: new Date().toISOString(),
          } as any)
          .eq("id", noteId);

        if (updateErr) {
          return { success: false, error: "Couldn't save your changes" };
        }
        // Saved through the doc: it stays current (lib/collab-lifecycle.ts).
        await touchCollabDoc(svc, noteId);

        void notifyNoteEdited(noteId, authenticatedUserId);

        // Best-effort attribution snapshot for the owner's history (routine
        // autosave category, so it's capped like other autosaves).
        try {
          await svc.from("note_versions").insert({
            note_id: noteId,
            author: authenticatedUserId,
            title: title ?? "",
            content: content ?? "",
            content_format: contentFormat || "markdown",
            reason: "autosave",
            note_version: nextVersion,
          } as any);
        } catch {}

        return { success: true };
      }

      case "removeUser": {
        const { noteId, username, currentUserId } = params;

        let removeUserQuery = supabase
          .from("shared_notes")
          .select("id")
          .eq("note_id", noteId)
          .eq("note_owner_id", authenticatedUserId || currentUserId);
        if (!authenticatedUserId) removeUserQuery = removeUserQuery.eq("storage", "redis");
        const { data: shareData } = await removeUserQuery.single();

        if (!shareData) {
          return {
            success: false,
            error: "Shared note not found or you don't have permission",
          };
        }

        // Ownership verified above with the authenticated client; the actual
        // delete needs the service role (readers table is service-role-only).
        const { error } = await createServiceRoleClient()
          .from("shared_notes_readers")
          .delete()
          .eq("shared_note", shareData.id)
          .eq("reader_username", username);

        if (error) {
          return { success: false, error: "Failed to remove user access" };
        }
        // The last editor removed: the note's Yjs doc goes (lib/collab-lifecycle.ts).
        if (authenticatedUserId) await dropCollabDocIfNotCollaborative(noteId);

        revalidatePath("/");
        return { success: true };
      }

      case "stopSharing": {
        const { noteId, currentUserId } = params;

        let stopSharingQuery = supabase
          .from("shared_notes")
          .delete()
          .eq("note_id", noteId)
          .eq("note_owner_id", authenticatedUserId || currentUserId);
        if (!authenticatedUserId) stopSharingQuery = stopSharingQuery.eq("storage", "redis");
        const { error } = await stopSharingQuery;

        if (error) {
          return { success: false, error: "Failed to stop sharing" };
        }
        // Not shared any more: the note's Yjs doc goes (lib/collab-lifecycle.ts).
        if (authenticatedUserId) await dropCollabDocIfNotCollaborative(noteId);

        revalidatePath("/");
        return { success: true };
      }

      default:
        return { success: false, error: "Unknown operation" };
    }
  } catch (error) {
    console.error(`Sharing operation ${operation} failed:`, error);
    return { success: false, error: "An unexpected error occurred" };
  }
}

// ===========================
// SIDEBAR: SHARED LISTS
// ===========================

export type SharedSource = "owned" | "granted" | "saved";

export interface SharedListItem {
  shortcode: string;
  title: string;
  /** "owned" = shared by you, "granted" = shared with you, "saved" = added by you via a link. */
  source: SharedSource;
  /** The underlying note id — set for "owned", so the owner opens it in their
   *  normal editor (not the recipient/shared-link view). */
  noteId?: string;
  /** Owner username (for granted/saved) — "Anonymous" when the share hides it. */
  owner?: string;
  /** Owner avatar URL (for granted/saved), when not anonymous. */
  ownerAvatar?: string | null;
  /** Link permission level: 'off' | 'view' | 'edit' | 'published'. */
  linkPermission?: string;
  /** True when the user bookmarked this via a link (so it's removable). */
  saved?: boolean;
  /** For owned shares. */
  isPublic?: boolean;
  viewCount?: number;
  readerCount?: number;
  createdAt?: string | null;
  /** The underlying note's last-edited time (for the "Last edited" sort). */
  updatedAt?: string | null;
  /** Per-recipient organization (granted/saved only; never leaked to the owner). */
  pinned?: boolean;
  hidden?: boolean;
  sortOrder?: number;
  /** Ids of the recipient's own tags applied to this shared note. */
  tagIds?: string[];
}

const isExpired = (expiresAt: string | null | undefined) =>
  !!expiresAt && new Date(expiresAt) < new Date();

/** Pull a shortcode out of a full share URL, a /n/<code> path, or a bare code. */
function extractShortcode(input: string): string | null {
  const trimmed = (input || "").trim();
  if (!trimmed) return null;
  const viaPath = trimmed.match(/\/n\/([A-Za-z0-9]{6,20})/);
  if (viaPath) return viaPath[1];
  if (/^[A-Za-z0-9]{6,20}$/.test(trimmed)) return trimmed;
  const lastSeg = trimmed.match(/\/([A-Za-z0-9]{6,20})\/?(?:[?#].*)?$/);
  if (lastSeg) return lastSeg[1];
  return null;
}

/**
 * Notes the signed-in user can view but doesn't own:
 *   - "granted" — an owner added them as a reader (shared_notes_readers)
 *   - "saved"   — they bookmarked a link themselves (saved_shared_notes)
 * A note that's both counts as "granted".
 */
export async function getSharedWithMe(): Promise<{
  success: boolean;
  error?: string;
  notes: SharedListItem[];
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in", notes: [] };

  // Service role — the reader can't read the owner's shared_notes/notes under RLS.
  const svc = createServiceRoleClient();

  // (a) owner-granted reader rows and (b) saved-by-link bookmarks are
  // independent — fetch them in parallel.
  const [readerRes, savedRes] = await Promise.all([
    svc
      .from("shared_notes_readers")
      .select("shared_note, role, pinned, sort_order, hidden")
      .eq("reader_id", user.id),
    svc
      .from("saved_shared_notes")
      .select("shortcode, pinned, sort_order")
      .eq("user_id", user.id),
  ]);
  const readerRows = (readerRes.data as any[]) || [];
  const savedRows = (savedRes.data as any[]) || [];

  const readerShareIds = readerRows.map((r) => r.shared_note);
  const roleByShareId = new Map<string, string>(
    readerRows.map((r) => [r.shared_note, r.role || "view"]),
  );
  // Per-recipient organization for granted notes, keyed by shared_note id.
  const grantMetaByShareId = new Map<string, { pinned: boolean; sortOrder: number; hidden: boolean }>(
    readerRows.map((r) => [
      r.shared_note,
      { pinned: !!r.pinned, sortOrder: r.sort_order ?? 0, hidden: !!r.hidden },
    ]),
  );
  const savedShortcodes = savedRows.map((r) => r.shortcode);
  const savedSet = new Set<string>(savedShortcodes);
  // Per-recipient organization for saved notes, keyed by shortcode.
  const savedMetaByShortcode = new Map<string, { pinned: boolean; sortOrder: number }>(
    savedRows.map((r) => [r.shortcode, { pinned: !!r.pinned, sortOrder: r.sort_order ?? 0 }]),
  );

  if (readerShareIds.length === 0 && savedShortcodes.length === 0) {
    return { success: true, notes: [] };
  }

  // Full share rows for granted (by id) + saved (by shortcode) in parallel, then
  // merge/dedupe — avoids the old separate shortcode round-trip and second
  // shared_notes read.
  const SHARE_COLS =
    "id, shortcode, note_id, note_owner_id, is_anonymous, storage, expires_at, created_at, link_permission";
  const [grantedSharesRes, savedSharesRes] = await Promise.all([
    readerShareIds.length
      ? svc.from("shared_notes").select(SHARE_COLS).in("id", readerShareIds)
      : Promise.resolve({ data: [] as any[] }),
    savedShortcodes.length
      ? svc.from("shared_notes").select(SHARE_COLS).in("shortcode", savedShortcodes)
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const grantedSharesData = (grantedSharesRes.data as any[]) || [];
  const sharesById = new Map<string, any>();
  grantedSharesData.forEach((s) => sharesById.set(s.id, s));
  ((savedSharesRes.data as any[]) || []).forEach((s) => {
    if (!sharesById.has(s.id)) sharesById.set(s.id, s);
  });
  const grantedSet = new Set<string>(grantedSharesData.map((s) => s.shortcode));

  const valid = [...sharesById.values()].filter((s) => !isExpired(s.expires_at));
  const allShortcodes = valid.map((s) => s.shortcode);
  if (allShortcodes.length === 0) return { success: true, notes: [] };

  const noteIds = Array.from(
    new Set(valid.filter((s) => s.storage !== "redis").map((s) => s.note_id)),
  );
  const ownerIds = Array.from(
    new Set(valid.filter((s) => !s.is_anonymous).map((s) => s.note_owner_id)),
  );

  // Notes (title/updated_at + trashed filter), owner identities, and the
  // recipient's tags are all independent — fetch them in one parallel wave.
  const [notesRes, authorsRes, tagRowsRes] = await Promise.all([
    noteIds.length
      ? svc.from("notes").select("id, title, deleted_at, updated_at").in("id", noteIds)
      : Promise.resolve({ data: [] as any[] }),
    ownerIds.length
      ? svc.from("authors").select("id, username, avatar_url").in("id", ownerIds)
      : Promise.resolve({ data: [] as any[] }),
    svc
      .from("shared_note_tags")
      .select("shortcode, tag_id")
      .eq("user_id", user.id)
      .in("shortcode", allShortcodes),
  ]);
  const noteById = new Map<
    string,
    { title: string | null; deleted_at: string | null; updated_at: string | null }
  >();
  ((notesRes.data as any[]) || []).forEach((n) =>
    noteById.set(n.id, { title: n.title, deleted_at: n.deleted_at, updated_at: n.updated_at }),
  );
  const authorById = new Map<string, { username: string | null; avatar_url: string | null }>();
  ((authorsRes.data as any[]) || []).forEach((a) =>
    authorById.set(a.id, { username: a.username, avatar_url: a.avatar_url }),
  );
  const tagsByShortcode = new Map<string, string[]>();
  ((tagRowsRes.data as any[]) || []).forEach((r) => {
    const arr = tagsByShortcode.get(r.shortcode) || [];
    arr.push(r.tag_id);
    tagsByShortcode.set(r.shortcode, arr);
  });

  // First pass: resolve title/owner and the stored viewer permission (all
  // in-memory). Notes the owner has trashed drop out of the recipient's list
  // too (A4), exactly as before.
  type Cand = {
    s: any;
    title: string;
    owner: string;
    ownerAvatar: string | null;
    granted: boolean;
    viewerPerm: string;
  };
  const cands: Cand[] = [];
  for (const s of valid) {
    let title = "Untitled";
    if (s.storage !== "redis") {
      const n = noteById.get(s.note_id);
      if (!n || n.deleted_at) continue;
      title = n.title || "Untitled";
    }

    let owner = "Anonymous";
    let ownerAvatar: string | null = null;
    if (!s.is_anonymous) {
      const a = authorById.get(s.note_owner_id);
      owner = a?.username || "Unknown";
      ownerAvatar = a?.avatar_url || null;
    }

    const granted = grantedSet.has(s.shortcode);
    const linkPerm = s.link_permission || (s.is_public ? "view" : "off");
    // For a granted note the reader cares about THEIR access: edit if the link
    // grants edit or they were personally made an editor, else view.
    const viewerPerm = granted
      ? (linkPerm === "edit" || roleByShareId.get(s.id) === "edit" ? "edit" : "view")
      : linkPerm;
    cands.push({ s, title, owner, ownerAvatar, granted, viewerPerm });
  }

  // Effective, not just stored: editing needs the OWNER's plan to allow
  // collaboration (enforce-at-read). If it doesn't, the note is view-only, so
  // the list matches what the note view actually shows — no "can edit" label on
  // a note that opens read-only. Batch the subscription rows (one query, deduped
  // per owner) rather than re-querying the same owner once per edit-note.
  const collabOwnerIds = Array.from(
    new Set(
      cands
        .filter((c) => c.viewerPerm === "edit" && c.s.storage !== "redis")
        .map((c) => c.s.note_owner_id),
    ),
  );
  const canCollabByOwner = new Map<string, boolean>();
  if (collabOwnerIds.length > 0) {
    const { data: subs } = await svc
      .from("subscriptions")
      .select("user_id, tier, status, plan_source, comp_until")
      .in("user_id", collabOwnerIds);
    const subByUser = new Map<string, any>();
    (subs || []).forEach((r: any) => subByUser.set(r.user_id, r));
    for (const ownerId of collabOwnerIds) {
      const tier = resolvePlanTier((subByUser.get(ownerId) ?? null) as SubscriptionRow | null);
      canCollabByOwner.set(ownerId, getLimits(tier).canCollaborate);
    }
  }

  const notes: SharedListItem[] = [];
  for (const c of cands) {
    let viewerPerm = c.viewerPerm;
    if (viewerPerm === "edit" && c.s.storage !== "redis" && !canCollabByOwner.get(c.s.note_owner_id)) {
      viewerPerm = "view";
    }
    // Per-recipient org: granted notes read from the reader row (by share id);
    // saved notes from the saved row (by shortcode). Saved notes are never
    // hidden — they use Remove instead.
    const grantMeta = grantMetaByShareId.get(c.s.id);
    const savedMeta = savedMetaByShortcode.get(c.s.shortcode);
    const pinned = c.granted ? !!grantMeta?.pinned : !!savedMeta?.pinned;
    const sortOrder = c.granted ? grantMeta?.sortOrder ?? 0 : savedMeta?.sortOrder ?? 0;
    const hidden = c.granted ? !!grantMeta?.hidden : false;

    notes.push({
      shortcode: c.s.shortcode,
      title: c.title,
      owner: c.owner,
      ownerAvatar: c.ownerAvatar,
      linkPermission: viewerPerm,
      createdAt: c.s.created_at,
      updatedAt: noteById.get(c.s.note_id)?.updated_at ?? null,
      source: c.granted ? "granted" : "saved",
      saved: savedSet.has(c.s.shortcode) && !c.granted,
      pinned,
      hidden,
      sortOrder,
      tagIds: tagsByShortcode.get(c.s.shortcode) || [],
    });
  }
  return { success: true, notes };
}

/** Notes the signed-in user has shared out. */
export async function getSharedByMe(): Promise<{
  success: boolean;
  error?: string;
  notes: SharedListItem[];
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in", notes: [] };

  const svc = createServiceRoleClient();
  const { data: shares } = await svc
    .from("shared_notes")
    .select("id, shortcode, note_id, is_public, view_count, storage, expires_at, link_permission, created_at")
    .eq("note_owner_id", user.id);

  const all = (shares as any[]) || [];

  // Titles/updated_at (+ trashed filter) and reader counts are independent —
  // fetch them in parallel.
  const noteIds = Array.from(
    new Set(all.filter((s) => s.storage !== "redis").map((s) => s.note_id)),
  );
  const shareIds = all.map((s) => s.id);
  const [notesRes, readersRes] = await Promise.all([
    noteIds.length
      ? svc.from("notes").select("id, title, deleted_at, updated_at").in("id", noteIds)
      : Promise.resolve({ data: [] as any[] }),
    shareIds.length
      ? svc.from("shared_notes_readers").select("shared_note").in("shared_note", shareIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const noteById = new Map<
    string,
    { title: string | null; deleted_at: string | null; updated_at: string | null }
  >();
  ((notesRes.data as any[]) || []).forEach((n) =>
    noteById.set(n.id, { title: n.title, deleted_at: n.deleted_at, updated_at: n.updated_at }),
  );
  const readerCountByShare = new Map<string, number>();
  ((readersRes.data as any[]) || []).forEach((r) =>
    readerCountByShare.set(r.shared_note, (readerCountByShare.get(r.shared_note) || 0) + 1),
  );

  const notes: SharedListItem[] = [];
  for (const s of all) {
    let title = "Untitled";
    if (s.storage !== "redis") {
      const n = noteById.get(s.note_id);
      // Skip notes that are in the trash or gone — a deleted note shouldn't
      // linger in "By me" (A4).
      if (!n || n.deleted_at) continue;
      title = n.title || "Untitled";
    }

    notes.push({
      shortcode: s.shortcode,
      title,
      source: "owned",
      noteId: s.note_id,
      isPublic: s.is_public,
      linkPermission: s.link_permission || (s.is_public ? "view" : "off"),
      viewCount: s.view_count || 0,
      readerCount: readerCountByShare.get(s.id) || 0,
      createdAt: s.created_at ?? null,
      updatedAt: noteById.get(s.note_id)?.updated_at ?? null,
    });
  }
  return { success: true, notes };
}

export interface SaveLinkResult {
  input: string;
  success: boolean;
  title?: string;
  shortcode?: string;
  error?: string;
}

/**
 * Validate one link/code and bookmark it. Runs the full ladder of checks:
 * is it a link/code, does it resolve to a JustNoted share, does that share
 * exist, is it expired, do you have access, is it your own note.
 */
async function resolveAndSaveLink(
  svc: ReturnType<typeof createServiceRoleClient>,
  userId: string,
  viewerUsername: string | null,
  rawLink: string,
): Promise<SaveLinkResult> {
  const input = (rawLink || "").trim();
  if (!input) return { input, success: false, error: "Empty line." };

  const shortcode = extractShortcode(input);
  if (!shortcode) {
    return { input, success: false, error: "Not a JustNoted share link or code." };
  }

  const { data: share } = await svc
    .from("shared_notes")
    .select("id, note_id, note_owner_id, is_public, storage, expires_at")
    .eq("shortcode", shortcode)
    .single();
  if (!share) return { input, success: false, error: "No shared note found for that." };
  if (isExpired((share as any).expires_at)) {
    return { input, success: false, error: "That link has expired." };
  }
  if ((share as any).note_owner_id === userId) {
    return { input, success: false, error: "You own this note." };
  }

  if (!(share as any).is_public) {
    const reader = viewerUsername
      ? (
          await svc
            .from("shared_notes_readers")
            .select("id")
            .eq("shared_note", (share as any).id)
            .eq("reader_username", viewerUsername)
            .maybeSingle()
        ).data
      : null;
    if (!reader) return { input, success: false, error: "You don't have access to this note." };
  }

  const { error: insertErr } = await svc
    .from("saved_shared_notes")
    .upsert({ user_id: userId, shortcode }, { onConflict: "user_id,shortcode", ignoreDuplicates: true });
  if (insertErr) {
    console.error("saveSharedNote insert failed:", insertErr);
    return { input, success: false, error: "Couldn't save that note." };
  }

  let title = "Shared note";
  if ((share as any).storage !== "redis") {
    const { data: n } = await svc.from("notes").select("title").eq("id", (share as any).note_id).single();
    title = (n as any)?.title || "Untitled";
  }
  return { input, success: true, title, shortcode };
}

/** Bookmark a single shared note by link/code. */
export async function saveSharedNoteByLink(
  link: string,
): Promise<{ success: boolean; error?: string; title?: string; shortcode?: string }> {
  const res = await saveSharedNotesByLinks([link]);
  const r = res.results[0];
  if (!r) return { success: false, error: res.error || "Couldn't add that." };
  return { success: r.success, error: r.error, title: r.title, shortcode: r.shortcode };
}

/** Bookmark many shared notes at once — one link or code per entry. */
export async function saveSharedNotesByLinks(
  links: string[],
): Promise<{ success: boolean; results: SaveLinkResult[]; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, results: [], error: "You need to be signed in." };

  const svc = createServiceRoleClient();
  const { data: viewerAuthor } = await svc
    .from("authors")
    .select("username")
    .eq("id", user.id)
    .single();
  const viewerUsername = (viewerAuthor as any)?.username ?? null;

  const results: SaveLinkResult[] = [];
  for (const link of links) {
    results.push(await resolveAndSaveLink(svc, user.id, viewerUsername, link));
  }

  revalidatePath("/");
  return { success: true, results };
}

/** Remove a bookmarked (added-by-link) shared note from the user's list. */
export async function unsaveSharedNote(
  shortcode: string,
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in" };

  const { error } = await supabase
    .from("saved_shared_notes")
    .delete()
    .eq("user_id", user.id)
    .eq("shortcode", shortcode);
  if (error) return { success: false, error: "Couldn't remove that." };

  revalidatePath("/");
  return { success: true };
}

// ===========================
// RECIPIENT-SIDE ORGANIZATION
// ===========================
// A recipient pins / reorders / hides / tags shared notes in THEIR view only.
// Granted-note state lives on the reader's own shared_notes_readers row and is
// written via the service role scoped by `.eq("reader_id", user.id)` (readers
// have no non-SELECT RLS policy on that table). Saved-note state and tags live
// on rows the recipient owns (user_id = auth.uid()), so they use the regular
// client under RLS. None of this touches the owner's note or other recipients.

/** Pin/unpin a shared note in the recipient's own view. */
export async function setSharedNotePinned(
  shortcode: string,
  source: "granted" | "saved",
  pinned: boolean,
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in" };
  try {
    if (source === "saved") {
      const { error } = await supabase
        .from("saved_shared_notes")
        .update({ pinned })
        .eq("user_id", user.id)
        .eq("shortcode", shortcode);
      if (error) return { success: false, error: "Couldn't update." };
    } else {
      const svc = createServiceRoleClient();
      const { data: share } = await svc
        .from("shared_notes")
        .select("id")
        .eq("shortcode", shortcode)
        .single();
      if (!share) return { success: false, error: "Shared note not found" };
      const { error } = await svc
        .from("shared_notes_readers")
        .update({ pinned })
        .eq("shared_note", (share as any).id)
        .eq("reader_id", user.id);
      if (error) return { success: false, error: "Couldn't update." };
    }
    revalidatePath("/");
    return { success: true };
  } catch {
    return { success: false, error: "Couldn't update." };
  }
}

/** Hide/unhide a shared note (granted notes only — saved notes use Remove). */
export async function setSharedNoteHidden(
  shortcode: string,
  hidden: boolean,
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in" };
  try {
    const svc = createServiceRoleClient();
    const { data: share } = await svc
      .from("shared_notes")
      .select("id")
      .eq("shortcode", shortcode)
      .single();
    if (!share) return { success: false, error: "Shared note not found" };
    const { error } = await svc
      .from("shared_notes_readers")
      .update({ hidden })
      .eq("shared_note", (share as any).id)
      .eq("reader_id", user.id);
    if (error) return { success: false, error: "Couldn't update." };
    revalidatePath("/");
    return { success: true };
  } catch {
    return { success: false, error: "Couldn't update." };
  }
}

/** Persist the recipient's manual order for one source (sort_order = index). */
export async function reorderSharedNotes(
  source: "granted" | "saved",
  orderedShortcodes: string[],
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in" };
  try {
    if (source === "saved") {
      await Promise.all(
        orderedShortcodes.map((sc, i) =>
          supabase
            .from("saved_shared_notes")
            .update({ sort_order: i })
            .eq("user_id", user.id)
            .eq("shortcode", sc),
        ),
      );
    } else {
      const svc = createServiceRoleClient();
      const { data: shares } = await svc
        .from("shared_notes")
        .select("id, shortcode")
        .in("shortcode", orderedShortcodes);
      const idByShortcode = new Map<string, string>(
        ((shares as any[]) || []).map((s) => [s.shortcode, s.id]),
      );
      await Promise.all(
        orderedShortcodes.map((sc, i) => {
          const id = idByShortcode.get(sc);
          if (!id) return Promise.resolve();
          return svc
            .from("shared_notes_readers")
            .update({ sort_order: i })
            .eq("shared_note", id)
            .eq("reader_id", user.id);
        }),
      );
    }
    revalidatePath("/");
    return { success: true };
  } catch {
    return { success: false, error: "Couldn't reorder." };
  }
}

/** Apply one of the recipient's own tags to a shared note. */
export async function addSharedNoteTag(
  shortcode: string,
  tagId: string,
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in" };
  try {
    // IDOR guard: the tag must belong to this user.
    const { data: tag } = await supabase
      .from("tags")
      .select("id")
      .eq("id", tagId)
      .eq("owner", user.id)
      .single();
    if (!tag) return { success: false, error: "Tag not found" };
    const { error } = await supabase
      .from("shared_note_tags")
      .upsert(
        { user_id: user.id, shortcode, tag_id: tagId },
        { onConflict: "user_id,shortcode,tag_id", ignoreDuplicates: true },
      );
    if (error) return { success: false, error: "Couldn't add tag." };
    revalidatePath("/");
    return { success: true };
  } catch {
    return { success: false, error: "Couldn't add tag." };
  }
}

/** Remove one of the recipient's tags from a shared note. */
export async function removeSharedNoteTag(
  shortcode: string,
  tagId: string,
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in" };
  try {
    const { error } = await supabase
      .from("shared_note_tags")
      .delete()
      .eq("user_id", user.id)
      .eq("shortcode", shortcode)
      .eq("tag_id", tagId);
    if (error) return { success: false, error: "Couldn't remove tag." };
    revalidatePath("/");
    return { success: true };
  } catch {
    return { success: false, error: "Couldn't remove tag." };
  }
}

/** Map of shortcode -> recipient's tag ids, for a set of shares. */
export async function bulkGetSharedNoteTags(
  shortcodes: string[],
): Promise<{ success: boolean; tags?: Record<string, string[]>; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not signed in" };
  if (shortcodes.length === 0) return { success: true, tags: {} };
  try {
    const { data } = await supabase
      .from("shared_note_tags")
      .select("shortcode, tag_id")
      .eq("user_id", user.id)
      .in("shortcode", shortcodes);
    const tags: Record<string, string[]> = {};
    ((data as any[]) || []).forEach((r) => {
      (tags[r.shortcode] ||= []).push(r.tag_id);
    });
    return { success: true, tags };
  } catch {
    return { success: false, error: "Couldn't load tags." };
  }
}
