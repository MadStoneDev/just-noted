# Private presence: add a broadcast-read policy before NEXT_PUBLIC_PRIVATE_REALTIME goes on

- **Status:** fixed 2026-12-02 (migration `20261202000000_presence_broadcast_read.sql`),
  verified locally on Realtime v2.129.3. **Left for you:** run
  `scripts/verify-realtime-presence.mjs` against production with two test
  accounts, then turn on `NEXT_PUBLIC_PRIVATE_REALTIME` (see "Done" below).
- **Severity:** blocker for the private-realtime rollout. Inert while the flag is off.
- **Area:** realtime authorisation. `supabase/migrations/20261003000000_realtime_presence_authz.sql`, `src/hooks/use-presence.ts`, `e2e/realtime-sync.spec.ts`

## Problem

Realtime v2.1xx (local is v2.129.3) authorises a `private: true` channel join
by checking **broadcast read**. Migration `20261003000000` was written for
v2.76.5 and only grants `presence` (the `presence_receive` / `presence_send`
policies on `realtime.messages` both require `extension = 'presence'`). So
the join is refused for everyone, including the note's owner and its share
recipients. If the flag were turned on today, presence would stop working for
all users.

## Fix

- **Presence is for the owner and share recipients only.** Public-link viewers
  must not see who is in the note. `can_access_note_live` is not the right gate:
  it also admits anyone when `shared_notes.is_public = true`. Add either:
  - a separate `security definer` check, e.g. `can_see_note_presence(p_note_id)`:
    the note exists and is not trashed, and the caller is `notes.author` or a
    `shared_notes_readers.reader_id`, with **no** `is_public` branch; or
  - a parameter on the existing function, e.g.
    `can_access_note_live(p_note_id, p_include_public boolean default true)`,
    so the yjs/content callers keep their current behaviour.
- New migration: a `SELECT` policy on `realtime.messages` for
  `extension = 'broadcast'` on `presence:<noteId>` topics, gated by that
  owner/recipient-only check. It admits the owner and share recipients, and
  denies outsiders, public-link-only viewers and trashed notes.
- Move the existing `presence_receive` / `presence_send` policies to the same
  check. They use `can_access_note_live` today, so a public-link viewer
  could currently join presence on a public note.
- Don't add a broadcast `INSERT` policy unless the client actually sends
  broadcasts on that topic.

## Done when

- The `test.fixme("private presence admits the owner and the share recipient")`
  in `e2e/realtime-sync.spec.ts` is changed to `test(...)` and passes.
- The existing "outsider refused" test still passes.
- New test: a signed-in user who is not the owner or a share recipient
  is refused `presence:<noteId>` on a note that has a public link
  (`is_public = true`).
- `scripts/verify-realtime-presence.mjs` passes with two test accounts.
- Only after all of the above: turn on `NEXT_PUBLIC_PRIVATE_REALTIME` (the
  `docs/mobile-readiness.md` checklist item).

## Done (2026-12-02)

- `public.can_see_note_presence(p_note_id)` (security definer): the note
  exists and isn't trashed, and the caller is its author or a
  `shared_notes_readers` row. No `is_public` branch.
- New `presence_broadcast_read` policy (SELECT, `extension = 'broadcast'`,
  `presence:<noteId>` topics) on that check; `presence_receive` /
  `presence_send` moved onto it too. No broadcast INSERT policy (the presence
  client never broadcasts there).
- `e2e/realtime-sync.spec.ts`: the fixme is now a test and passes (owner and
  share recipient admitted); new test: an outsider is refused on a note with a
  public link, and a trashed note refuses its owner. The "outsider refused"
  test still passes.
- `scripts/verify-realtime-presence.mjs`: prerequisites updated; optional
  `RT_PUBLIC_NOTE_ID` check.
- The app (milestone e) joins `presence:<noteId>` exactly as the web does and
  reads whether it's private from `GET /api/v1/config`
  (`NEXT_PUBLIC_PRIVATE_REALTIME`), so the two always meet in the same channel.

**To finish the rollout:** apply the migration in production, run the verify
script there with two accounts (`RT_PUBLIC_NOTE_ID` and `RT_TRASHED_NOTE_ID`
set too), then set `NEXT_PUBLIC_PRIVATE_REALTIME=1` in Coolify and redeploy.
The `yjs:` channels are still public: that's the separate yjs private-channel
migration (`docs/mobile-readiness.md` §b).

## Production check (2026-12-03)

`scripts/verify-realtime-presence.mjs` against production refused the owner
too, with the presence policies and `can_see_note_presence` in place and the
rule returning true for the participant in SQL. Simulating Realtime's join
check in Studio found the cause outside the policies: in production the
`authenticated` role had **no USAGE on schema `realtime`** and **no SELECT on
`realtime.messages`** ("permission denied for schema realtime"), so the read
Realtime does as the user failed before RLS ran. Supabase normally grants
both (with INSERT/UPDATE) to anon, authenticated and service_role; the local
stack has them.

Fix: `20261203000000_realtime_role_grants.sql` restores those grants (RLS
still decides every row). Apply it in production, then re-run the check.

After applying it, `scripts/verify-realtime-presence.mjs` passed against
production (2026-12-03): participant admitted; outsider, public-link outsider
and trashed note refused. Remaining: turn on `NEXT_PUBLIC_PRIVATE_REALTIME`.

## Live-editing channels (2026-12-03)

`yjs:<noteId>` is private too now, on the same flag: migration
`20261203000001_yjs_private_channels.sql` (join/listen: the presence rule;
send: `can_edit_note_live`, editors only). Apply it in production **before**
deploying the web build that joins `yjs:` privately (with the flag already
on, that build's live editing is refused until the policies exist). Then run
`scripts/verify-realtime-presence.mjs` again: it now checks `yjs:` as well.
