-- Private presence: admit the owner and share recipients on Realtime v2.1xx.
-- (docs/tickets/private-realtime-presence-broadcast-read.md)
--
-- Realtime v2.1xx authorises a `private: true` join by checking BROADCAST read
-- on realtime.messages. 20261003000000 (written for v2.76.5) only granted the
-- presence extension, so every join was refused, the owner's included. This
-- adds the broadcast-read policy for presence:<noteId> topics.
--
-- Presence is for the note's owner and its share recipients only: public-link
-- viewers must not see who is in the note. can_access_note_live() admits anyone
-- when shared_notes.is_public is set (right for yjs/content, wrong here), so
-- presence gets its own check with no public branch, and the existing
-- presence_receive / presence_send policies move onto it.
--
-- No broadcast INSERT policy: the presence client never sends broadcasts on
-- presence:<noteId> (only presence track/untrack, covered by presence_send).

create or replace function public.can_see_note_presence(p_note_id uuid)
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
                   where sn.note_id = p_note_id and r.reader_id = (select auth.uid())::text)
     );
$$;

revoke execute on function public.can_see_note_presence(uuid) from public, anon;
grant  execute on function public.can_see_note_presence(uuid) to authenticated;

-- Join (v2.1xx): broadcast read on presence:<noteId>.
drop policy if exists "presence_broadcast_read" on realtime.messages;
create policy "presence_broadcast_read" on realtime.messages
  for select to authenticated
  using ( extension = 'broadcast'
          and public.can_see_note_presence(public.realtime_note_id('presence')) );

-- Presence itself (both versions): same owner/recipient-only check.
drop policy if exists "presence_receive" on realtime.messages;
create policy "presence_receive" on realtime.messages
  for select to authenticated
  using ( extension = 'presence'
          and public.can_see_note_presence(public.realtime_note_id('presence')) );

drop policy if exists "presence_send" on realtime.messages;
create policy "presence_send" on realtime.messages
  for insert to authenticated
  with check ( extension = 'presence'
               and public.can_see_note_presence(public.realtime_note_id('presence')) );
