# Store privacy answers: Google Play Data safety and Apple App Privacy

Draft answers for the two store forms, based on what the app sends off the
phone in version 0.5.x (checked against the code on 2026-12-05; Speak a note
added 2026-12-18, which changes no answer on either form). Re-check
them whenever the app starts sending something new: a new SDK, analytics, or
push notifications.

## What the app actually sends, and where

| Data | When | Where it goes | Code |
|---|---|---|---|
| Email address, sign-in tokens | Signing in (optional) | Supabase Auth (our server) | `src/lib/auth.tsx` |
| Name (only if set on the website) | Signed in | Supabase | read only |
| Notes: title, content, notebooks, tags, pins, version history | Signed in; account notes only | Our server (`/api/v1`, Supabase) | `src/sync/*` |
| Shared-note chat messages, photos, GIFs, voice messages | Sending one in a shared note's chat | Our server; files in Cloudflare R2 | `src/collab/chat*` |
| Notebook cover photos | Uploading a cover | Cloudflare R2 through our server | `src/components/cover-picker.tsx` |
| Sharing: other people's email addresses you share with | Sharing a note | Our server | `src/components/share-sheet.tsx` |
| User ID (the account's id) | Signed in | Our server; RevenueCat as the purchase app-user id | `src/billing/purchases.ts` |
| Purchase history (Scribe subscription) | Buying or restoring | Apple / Google, RevenueCat, our server | `src/billing/*` |
| Crash reports: stack trace, app version and build, device model, OS version, release | A crash or error (when the Sentry DSN is set) | Sentry | `src/lib/sentry.ts` |
| Bot check signals (IP address, browser signals) | Sign-in screen (Cloudflare Turnstile) | Cloudflare | `src/components/turnstile.tsx` |
| "When I open JustNoted" and other settings | Signed in | Our server (`user_settings`) | `src/lib/startup-pref.ts` |

These never leave the phone:
- Local notes (written without an account). They stay in SQLite on the phone.
- The notes cache, the outbox, drafts and view state.
- The photo library. Only the one photo you pick is uploaded.
- The microphone. Only a recorded voice message you send is uploaded.
- Your voice in **Speak a note** (0.5.15). It's turned into text on the phone
  (on-device recognition is required, never a cloud service; on iOS 26+ it's
  Apple's SpeechTranscriber, whose language model iOS may fetch from Apple the
  first time: a download, with no audio or text sent), never recorded to
  a file and never sent: not to us, Apple or Google. The app says "Audio stays on
  this phone". The resulting words are ordinary note text: synced with an
  account, seen by the people a note is shared with (the sheet says so first),
  and never sent from a phone-only note.

Not used at all:
- Advertising and ad IDs
- Analytics or session replay in the app (LogRocket and Google Analytics are web only)
- Location
- Contacts
- Tracking across other companies' apps or sites
- Selling data

Sentry is set up without personal data: `sendDefaultPii: false`, no user id,
email or IP attached. Crash data is therefore "not linked to the user".

## Google Play: Data safety

**Overview questions**
- Does your app collect or share any of the required user data types? **Yes**
- Is all of the user data collected by your app encrypted in transit? **Yes** (HTTPS only; release builds allow no cleartext traffic)
- Do you provide a way for users to request that their data is deleted? **Yes**: in the app (Settings › Account › Delete account) and on the web at `https://justnoted.app/delete-account`
- Account creation: **the app lets users create an account** (email sign-in with a one-time code). Users can use the app without an account.
- Delete account URL: `https://justnoted.app/delete-account`

**Data types.** "Shared" means sent to a third party that isn't our service
provider. Our processors (Supabase, Cloudflare, Sentry and RevenueCat, acting for
us) don't count as sharing under Google's definition, so every row is
**Collected: yes, Shared: no**.

| Category › type | Required or optional | Purposes | Ephemeral? |
|---|---|---|---|
| Personal info › Email address | Optional (only with an account) | App functionality, Account management | No |
| Personal info › Name | Optional | App functionality, Account management | No |
| Personal info › User IDs | Optional | App functionality, Account management | No |
| Financial info › Purchase history | Optional | App functionality (unlocking Scribe) | No |
| Messages › Other in-app messages (shared-note chat) | Optional | App functionality | No |
| Photos and videos › Photos (chat photos, notebook covers) | Optional | App functionality | No |
| Audio › Voice or sound recordings (chat voice messages) | Optional | App functionality | No |
| Files and docs (notes) | Optional | App functionality | No |
| App info and performance › Crash logs | Collected automatically | Analytics (stability), App functionality | No |
| App info and performance › Diagnostics | Collected automatically | Analytics (stability) | No |
| Device or other IDs | **Not collected** (Sentry sends no device id; Turnstile uses no persistent id) | | |

**Speak a note changes nothing here.** Google counts data as collected only when
it's sent off the phone, and this audio isn't. "Voice or sound recordings" is
already declared because of chat voice messages: leave it, with the same
purpose. The app already had the `RECORD_AUDIO` permission.

Not collected: location, web browsing, contacts, calendar, health and
fitness, app activity (no analytics), and anything else not listed above.

## Apple: App Privacy (App Store Connect › App Privacy)

- Do you or your partners collect data from this app? **Yes**
- **Tracking:** No. Nothing in the app is used to track users, and there's no IDFA or App Tracking Transparency prompt.

Each type below is **Linked to the user: Yes** and **Used for tracking: No**,
except where the table says otherwise.

| Apple data type | Purposes | Linked |
|---|---|---|
| Contact Info › Email Address | App Functionality | Yes |
| Contact Info › Name | App Functionality | Yes |
| User Content › Photos or Videos | App Functionality | Yes |
| User Content › Audio Data | App Functionality | Yes |
| User Content › Other User Content (notes, chat messages) | App Functionality | Yes |
| Identifiers › User ID | App Functionality | Yes |
| Purchases › Purchase History | App Functionality | Yes |
| Diagnostics › Crash Data | App Functionality (stability) | **No** |
| Diagnostics › Performance Data | App Functionality | **No** (only if Sentry tracing is turned on; the default sample rate is 0, so leave it off the form unless that changes) |
| Diagnostics › Other Diagnostic Data | App Functionality | **No** |

**Speak a note changes nothing here.** Apple's definition of "collect" is also
sending data off the device. Audio Data stays declared for chat voice messages.
The app now also asks for Speech Recognition (`NSSpeechRecognitionUsageDescription`
in `app.json`); that's a prompt on the phone, not an App Privacy answer.

Not collected: Health and Fitness, Financial Info (card details: the store
handles payment), Location, Sensitive Info, Contacts, Browsing History, Search
History, Device ID, Usage Data (no analytics), Other Data.

**Privacy policy URL:** `https://justnoted.app/privacy-policy`.
**Account deletion** (guideline 5.1.1(v)): Settings › Account › Delete account in the app.

## Before submitting, check

1. The privacy policy names Sentry (crash reports) and RevenueCat (in-app
   purchases) among the services used. If it doesn't, add them before
   submitting. The stores compare the form with the policy.
2. Production builds have `EXPO_PUBLIC_SENTRY_DSN` set (otherwise crash data
   isn't collected and those rows can be removed).
3. If push notifications, analytics or tracing are added later, update both
   forms.
