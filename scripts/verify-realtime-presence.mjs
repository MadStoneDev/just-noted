// Verify private-channel authorization against our self-hosted Realtime:
// presence:<noteId> (who's in the note) and yjs:<noteId> (live editing).
// Proves a participant can join both while a non-participant is denied.
//
// Prereqs: apply supabase/migrations/20261003000000_realtime_presence_authz.sql,
// 20261202000000_presence_broadcast_read.sql (Realtime v2.1xx authorises a
// private join on broadcast read; without it everyone is refused),
// 20261203000000_realtime_role_grants.sql and, for the yjs checks,
// 20261203000001_yjs_private_channels.sql.
// Creds come ONLY from env vars (never paste them). Needs @supabase/supabase-js
// (already a dependency).
//
// Required env:
//   SUPABASE_URL              your self-hosted Supabase URL
//   SUPABASE_ANON_KEY         anon public key
//   RT_PARTICIPANT_EMAIL      a user who CAN access RT_NOTE_ID (owner or reader)
//   RT_PARTICIPANT_PASSWORD
//   RT_OUTSIDER_EMAIL         a user who CANNOT access RT_NOTE_ID
//   RT_OUTSIDER_PASSWORD
//   RT_NOTE_ID                a note id the participant can access (owner,
//                             or shared with them as Can edit, for the yjs
//                             send check)
// Optional:
//   RT_TRASHED_NOTE_ID        a note the participant owns but has trashed
//   RT_PUBLIC_NOTE_ID         a note with a public link that the OUTSIDER is not
//                             shared with: presence must still refuse them
//
// Run:  node scripts/verify-realtime-presence.mjs

import { createClient } from "@supabase/supabase-js";

const need = (k) => {
  const v = process.env[k];
  if (!v) { console.error(`Missing env ${k}`); process.exit(2); }
  return v;
};

const URL = need("SUPABASE_URL");
const ANON = need("SUPABASE_ANON_KEY");
const NOTE_ID = need("RT_NOTE_ID");
const TRASHED_NOTE_ID = process.env.RT_TRASHED_NOTE_ID || null;

// Try to join presence:<noteId> as a signed-in user. Resolves to the terminal
// subscribe status: "SUBSCRIBED" (allowed) or "CHANNEL_ERROR"/"TIMED_OUT" (denied),
// plus every channel error seen while joining and leaving. The errors are
// returned, not printed here, so expect() prints them under their own check
// (printing them here put each one under the previous check's line).
async function tryJoin(email, password, noteId, prefix = "presence") {
  const supabase = createClient(URL, ANON, { auth: { persistSession: false } });
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  await supabase.realtime.setAuth(data.session.access_token);

  const channel = supabase.channel(`${prefix}:${noteId}`, {
    config: { presence: { key: data.user.id }, private: true },
  });

  const errors = [];
  const status = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve("TIMED_OUT"), 8000);
    channel.subscribe((s, err) => {
      if (err) errors.push(err.message || String(err));
      if (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "CLOSED" || s === "TIMED_OUT") {
        clearTimeout(timer);
        resolve(s);
      }
    });
  });

  try { await supabase.removeChannel(channel); } catch {}
  await supabase.auth.signOut().catch(() => {});
  return { status, errors };
}

const expect = (label, result, wanted) => {
  const ok = result.status === wanted;
  console.log(`${ok ? "✓" : "✗"} ${label}: got ${result.status}, expected ${wanted}`);
  for (const e of result.errors) console.log(`   (channel error: ${e})`);
  return ok;
};

(async () => {
  let allOk = true;
  console.log("Private presence authorization check\n");

  const pEmail = need("RT_PARTICIPANT_EMAIL"), pPass = need("RT_PARTICIPANT_PASSWORD");
  const oEmail = need("RT_OUTSIDER_EMAIL"), oPass = need("RT_OUTSIDER_PASSWORD");

  allOk &= expect("participant can join their note", await tryJoin(pEmail, pPass, NOTE_ID), "SUBSCRIBED");
  allOk &= expect("non-participant is denied", await tryJoin(oEmail, oPass, NOTE_ID), "CHANNEL_ERROR");

  const PUBLIC_NOTE_ID = process.env.RT_PUBLIC_NOTE_ID || null;
  if (PUBLIC_NOTE_ID) {
    allOk &= expect("a public link doesn't admit an outsider to presence", await tryJoin(oEmail, oPass, PUBLIC_NOTE_ID), "CHANNEL_ERROR");
  } else {
    console.log("· (set RT_PUBLIC_NOTE_ID to also check a public-link note)");
  }

  if (TRASHED_NOTE_ID) {
    allOk &= expect("trashed note blocks the owner too", await tryJoin(pEmail, pPass, TRASHED_NOTE_ID), "CHANNEL_ERROR");
  } else {
    console.log("· (set RT_TRASHED_NOTE_ID to also check the trashed-note case)");
  }

  // Live editing (yjs:<noteId>): the same people as presence.
  allOk &= expect("participant can join the note's live-editing channel", await tryJoin(pEmail, pPass, NOTE_ID, "yjs"), "SUBSCRIBED");
  allOk &= expect("non-participant is denied live editing", await tryJoin(oEmail, oPass, NOTE_ID, "yjs"), "CHANNEL_ERROR");
  if (PUBLIC_NOTE_ID) {
    allOk &= expect("a public link doesn't admit an outsider to live editing", await tryJoin(oEmail, oPass, PUBLIC_NOTE_ID, "yjs"), "CHANNEL_ERROR");
  }
  if (TRASHED_NOTE_ID) {
    allOk &= expect("trashed note blocks live editing for the owner too", await tryJoin(pEmail, pPass, TRASHED_NOTE_ID, "yjs"), "CHANNEL_ERROR");
  }

  console.log(`\n${allOk ? "PASS — private presence and live-editing authorization work." : "FAIL — see above."}`);
  process.exit(allOk ? 0 : 1);
})().catch((e) => { console.error("Error:", e.message); process.exit(2); });
