# Store reviewer sign-in

App Store and Google Play reviewers can't receive the emailed sign-in code. A
short list of exact addresses may sign in with one fixed review code instead.
Code: `src/lib/review-login.ts` (rules), `src/app/get-access/actions.ts` (web),
`src/app/api/auth/review-sign-in/route.ts` (app), the send-email hook (no mail
to reviewer addresses), `apps/mobile/src/lib/review-sign-in.ts`.

## Settings (Coolify, the web app's environment)

| Variable | Value |
| --- | --- |
| `REVIEW_LOGIN_EMAILS` | Comma-separated addresses, matched exactly (case-insensitive). |
| `REVIEW_LOGIN_CODE` | At least 12 characters. Shorter, or either variable empty: the feature is off. |

Make the code something you can paste into a form and a reviewer can type on a
phone: letters and digits, 16+ characters, e.g. `openssl rand -base64 18 | tr -d '/+=' | cut -c1-16`.

Rules: no email is sent to a reviewer address; the code is compared in constant
time; per-IP limits match Supabase's sign-in limits (30 per 5 minutes) plus 10
wrong codes per address per 5 minutes; every reviewer sign-in is logged
(`[auth] reviewer sign-in` with the address and time, never the code). Every
other address is unchanged: it gets an emailed code, and the review code does
nothing for it.

To turn it off after review: empty either variable and redeploy.

## Demo account

    node scripts/seed-review-account.mjs <email>          # dry run: prints target and content
    node scripts/seed-review-account.mjs <email> --yes    # create, or reset to the sample content

Reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the
environment or `.env.local` (`--env-file <path>` for another file). HTTPS only
(Supabase Admin API + REST), no database connection string. Creates the account
if missing on the Draft plan with three notes ("Welcome to JustNoted" with
headings, in the "Getting started" notebook; "Weekend to-do" with a task list;
"Story ideas", tagged "ideas"). Re-running replaces the account's notes,
notebooks and tags with the samples and resets the plan to Draft (removing a
sandbox purchase from an earlier review).

It only resets an account it created (marked `app_metadata.review_demo`); an
existing account without the mark is refused so a typo can't wipe someone's
notes. `--adopt` overrides that for an account you know is the demo one.

### Showcase content (store screenshots)

    node scripts/seed-review-account.mjs <email> --showcase --partner <email2> --yes

Six notes on varied topics ("Weekly review" pinned, with a task list; "Lisbon in
May" with headings, lists and a quote; "Packing list"; "Lemon olive-oil cake";
"Story ideas"; "Book club: March"), two notebooks with covers ("Lisbon trip",
the ocean gradient; "Kitchen", the stock coffee photo) and four tags. `<email2>`
is a second demo account (username samrivera, on Scribe through a manual
grant) that owns "Community garden plan", shared with `<email>` as Can edit,
with three chat messages between the two. The main account (alexmorgan) stays
on Draft. Re-running resets both accounts. Running the plain command (without
`--showcase`) afterwards puts the main account back to the three review notes;
the partner's shared note stays until the next `--showcase` run.

Both addresses must be in `REVIEW_LOGIN_EMAILS` to sign in to them with the
review code (the partner signs in on the web, for the live cursor).

Without typing either address (both come from `REVIEW_LOGIN_EMAILS`: the
`+partner` one and the same address without it), and with every address it
prints masked:

    node scripts/seed-review-account.mjs --showcase --review-accounts          # dry run
    node scripts/seed-review-account.mjs --showcase --review-accounts --yes

### Capturing the Android screenshots

Emulator: the `jn_store_pixel7` AVD (Pixel 7, 1080×2400, Android 15). Light
and dark come from the system setting: `adb shell cmd uimode night no|yes`.
Capture: `adb exec-out screencap -p > docs/store/screenshots/android/<name>-<light|dark>.png`.

1. Production APK of the current version on the emulator, signed in to the
   main demo account with the review code.
2. Notes list; a note open with the formatting bar showing; Notebooks;
   "Community garden plan" from Shared with its chat open while the partner is
   signed in on the web and has the same note open (their cursor shows);
   search with a tag filter; Settings › Plan.

Captured from production builds on 1080×2400 (`docs/store/screenshots/android/`): `1-notes-list`,
`2-editor-formatting`, `4a-shared-note` and `5-search-filter` on 2026-12-14 from 0.5.10
build 16 (after the 0.5.9/0.5.10 web deploy and a re-seed); the others on 2026-12-13
from 0.5.8 build 14 (first set 2026-12-12 from 0.5.6). Screens:
`1-notes-list`, `2-editor-formatting`, `3-notebooks-grid`, `4a-shared-note`,
`4b-shared-chat` (on a phone the chat is a full screen of its own),
`5-search-filter` ("walk" with the travel tag), `6-settings-plan`. Notes:

- Status bar: Android's demo mode (`sysui_demo_allowed`, then the
  `com.android.systemui.demo` broadcasts: clock 09:41, full battery and signal,
  no notifications). The app's own UI is untouched.
- Editor (taken scrolled to the top, so the large title shows): the emulator
  exposes a PS/2 keyboard, so Gboard shows only a floating toolbar over the
  text. For that shot clear the keyboards (`settings put secure
  enabled_input_methods '""'` and `default_input_method '""'`; `ime disable`
  alone makes Android fall back to Gboard or voice input) and turn the spell
  checker off (`spell_checker_enabled 0`; reopen the note to drop old
  squiggles). Save the three settings first and put them back after. Tap the
  caret in, then swipe down to the top: the note shows its cursor and the
  formatting bar. The caret blinks: take a few frames and keep one with it.
- Notes list and search: the drawer's second stage (swipe right) shows the
  rail; the search shot uses the first stage (panel only).
- Open a full-screen sheet (the chat) in the mode being captured: a Modal
  copies the status bar style when it opens, so switching light/dark with it
  open leaves dark icons on black.
- Settings' main page shows the account's address: don't capture it.
- The Sign in screen's Cloudflare check needs a person to tick it.
- Shared note: the partner signs in on the web with a session from
  `POST /api/auth/review-sign-in` (the review code; no admin key), set as the
  `@supabase/ssr` cookie in a headless browser, and opens the note there
  (their caret shows in the app). From the web build of 0.5.9 on (once it is
  deployed from main) the owner's editor joins the note's presence itself and
  its caret carries the partner's name and colour: no presence script, and
  the name tag can be captured. Before that deploy, the 0.5.8 captures joined
  `presence:<noteId>` from Node and waited for the "Someone" tag to fade.
  On the partner's page: decline the privacy banner; `.env.local` has CRLF
  line endings (split on `/\r?\n/`); the note list has a hidden, inert copy
  at desktop width, so click the visible `[data-note-card]` (or skip it when
  the note is already open). To keep the name tag showing (it fades 2 s after
  a move), the partner clicks the line and presses Home, then End, every 3 s;
  keep the frame that has it. The chat's unread badge after a re-seed: open
  the chat once and come back.
- Status bar Wi-Fi: add `-e fully true` to the demo-mode `network` broadcast,
  or the icon shows "!".

## Reviewer instructions (paste into the stores)

App Store Connect → the app → the version → **App Review Information** →
Sign-in required: User name = the review address, Password = the review code,
and this in **Notes**. Play Console → the app → **App content → App access** →
"All or some functionality is restricted" → add instructions: name "Demo
account", username = the review address, password = the review code, and this
in **Any other information**.

> JustNoted signs in with a one-time code sent by email, with no password. For
> review, use the demo account below; no email is needed.
>
> 1. The app works without an account. To sign in, open **Settings** and tap
>    **Sign in (optional)**.
> 2. Enter the email: **REVIEW_EMAIL** and tap **Send code**. No email will arrive.
> 3. On the "Check your email" screen, tap **Have a review code?**
> 4. Enter this code instead of waiting for an email: **REVIEW_CODE**, then tap
>    **Sign in with review code**.
>
> The account is on the free Draft plan and has sample notes, a notebook and a
> tag. Purchases (Scribe, monthly or yearly) go through the store's sandbox
> (App Store sandbox / Google Play test purchases); no real money is charged.
