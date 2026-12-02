-- Private live-editing channels: yjs:<noteId> (milestone e, R6).
-- (docs/tickets/private-realtime-presence-broadcast-read.md, docs/mobile-readiness.md §b)
--
-- The collaborative editor (web and app) exchanges Yjs doc updates, awareness
-- (carets) and sync requests as broadcasts on yjs:<noteId>, and tracks
-- presence there to know who else is in the room. Until now that channel was
-- public: anyone who knew a note id could listen to its edits and inject
-- their own. With NEXT_PUBLIC_PRIVATE_REALTIME on, both clients join it with
-- `private: true` and these policies decide:
--
--   * Join, listen, presence: the same people as presence:<noteId>
--     (can_see_note_presence): the note's owner and the people it is shared
--     with. No public-link route in. A trashed note admits nobody.
--   * Send (broadcast INSERT: edits, carets, sync requests): only those who
--     can edit: the owner, a recipient given Can edit, or a recipient whose
--     note's link allows editing (the web's canEdit). A view-only recipient
--     may listen but can't inject edits.
--
-- Inert until the flag is on: RLS on realtime.messages only applies to
-- channels joined with private: true. Needs 20261003000000 (realtime_note_id),
-- 20261202000000 (can_see_note_presence) and 20261203000000 (grants).

create or replace function public.can_edit_note_live(p_note_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_note_id is not null
     and (select auth.uid()) is not null
     and exists (select 1 from public.notes n where n.id = p_note_id and n.deleted_at is null)
     and (
          exists (select 1 from public.notes n
                   where n.id = p_note_id and n.author = (select auth.uid()))
       or exists (select 1 from public.shared_notes sn
                    join public.shared_notes_readers r on r.shared_note = sn.id
                   where sn.note_id = p_note_id
                     and r.reader_id = (select auth.uid())::text
                     and (r.role = 'edit' or sn.link_permission = 'edit'))
     );
$$;

revoke execute on function public.can_edit_note_live(uuid) from public, anon;
grant  execute on function public.can_edit_note_live(uuid) to authenticated;

-- Join + receive (Realtime v2.1xx authorises a private join on broadcast read).
drop policy if exists "yjs_broadcast_read" on realtime.messages;
create policy "yjs_broadcast_read" on realtime.messages
  for select to authenticated
  using ( extension = 'broadcast'
          and public.can_see_note_presence(public.realtime_note_id('yjs')) );

-- Send edits, carets and sync requests: editors only.
drop policy if exists "yjs_broadcast_send" on realtime.messages;
create policy "yjs_broadcast_send" on realtime.messages
  for insert to authenticated
  with check ( extension = 'broadcast'
               and public.can_edit_note_live(public.realtime_note_id('yjs')) );

-- Presence on the yjs channel (the provider counts who else is in the room).
drop policy if exists "yjs_presence_receive" on realtime.messages;
create policy "yjs_presence_receive" on realtime.messages
  for select to authenticated
  using ( extension = 'presence'
          and public.can_see_note_presence(public.realtime_note_id('yjs')) );

drop policy if exists "yjs_presence_send" on realtime.messages;
create policy "yjs_presence_send" on realtime.messages
  for insert to authenticated
  with check ( extension = 'presence'
               and public.can_see_note_presence(public.realtime_note_id('yjs')) );
