-- Realtime: the API roles' standard grants on the realtime schema.
-- (docs/tickets/private-realtime-presence-broadcast-read.md)
--
-- A private channel join makes Realtime read realtime.messages AS the user
-- (role authenticated), so RLS can decide. That needs USAGE on schema realtime
-- and SELECT on realtime.messages. Supabase normally grants both (with INSERT
-- and UPDATE) to anon, authenticated and service_role; production was missing
-- them, so every private join was refused ("permission denied for schema
-- realtime"), the note's owner included, whatever the policies said.
--
-- These grants open nothing by themselves: RLS on realtime.messages still
-- decides every row (only the presence_* policies exist, all "to authenticated").
--
-- realtime.messages belongs to supabase_realtime_admin; postgres can use it but
-- not always grant on it, so if the plain GRANT didn't take, grant as its owner.
do $$
begin
  grant usage on schema realtime to anon, authenticated, service_role;
  grant select, insert, update on realtime.messages to anon, authenticated, service_role;
  if not has_table_privilege('authenticated', 'realtime.messages', 'SELECT') then
    begin
      execute 'set local role supabase_realtime_admin';
      grant select, insert, update on realtime.messages to anon, authenticated, service_role;
      execute 'reset role';
    exception when others then
      raise exception 'could not grant on realtime.messages as % (%): run this as supabase_admin', session_user, sqlerrm;
    end;
  end if;
  if not (has_schema_privilege('authenticated', 'realtime', 'USAGE')
          and has_table_privilege('authenticated', 'realtime.messages', 'SELECT')) then
    raise exception 'realtime grants still missing for authenticated after granting (as %)', session_user;
  end if;
end $$;
