# JustNoted native app (React Native / Expo): plan

_Written 2026-11-30 against `main` @ `4ae7a5b`. Planning only: no app code yet. File paths are as of that commit._

This plan builds on `docs/mobile-readiness.md` (the audit from 2026-11-06). Where the two disagree, this plan wins, and the reason is given in [§0](#0-what-changed-from-mobile-readinessmd).

**Fixed decisions (yours, not reopened here)**

- Scribe is sold by in-app purchase on iOS and Android (RevenueCat). Stripe, in-app and manual (`plan_source='manual'`) plans give one entitlement. Nobody is billed twice, and no source ever downgrades a plan that belongs to another source. Both stores' small-business rates. Prices as close to A$7/month and A$70/year as the store price points allow.
- ~~Guests work as on the website: guest notes via the Valkey API, with the recovery key.~~ **Changed 2026-12-01: the app is fully standalone** (see "Standalone" below). Notes made without an account live on the device only (SQLite): no Valkey, no API, no server. Signing in is optional and only adds sync.
- iOS and Android ship together, from the first build.
- v1 has full parity with the website: live collaboration, notebooks, tags, search, version history, sharing, offline.

---

## Standalone, offline-first (decided 2026-12-01; the final production design)

JustNoted mobile works on the phone alone: no PC, no network, no server. This is how the app ships, not a stopgap until the API is deployed.

- **Local notes** (no account) are stored in SQLite on the device and nowhere else. Nothing on launch or while writing needs the network: no account, no captcha, no guest id, no Valkey, no API calls. This replaces the earlier "guests via the Valkey API, like the web" decision for the app. (The web keeps its Valkey guests.)
- **The app tells people plainly**, on first launch, at the top of the notes list and in Settings: *"Notes without an account are saved only on this phone. Sign in to sync and back them up."*
- **Signing in is optional and only adds sync.** Every note, account notes included, is saved on the phone (SQLite) the moment it changes; nothing waits on the network. The account's notes are read from Supabase and written through `/api/v1` from the outbox. Flight mode, no signal, server down: the app works fully, queues, and syncs when the connection returns. If the server is unreachable, or doesn't have `/api/v1` yet (production until this work is deployed), the app keeps working fully: changes wait in the account's outbox and go up when the server is ready. A missing API (a 404/405 that isn't one of our JSON answers) is "not ready", never "note deleted", and doesn't count towards "Sync problem".
- **Moving local notes into the account:** offered right after signing in ("Move your notes into your account?"), and any time from the notes list, Settings or a note's menu. Done on the phone: each note becomes an account note with the same id, written to the account's SQLite and queued as a create, and the local copy goes. It works offline; the outbox uploads them when it can. Repeating it never duplicates a note.
- **No recovery key for local notes in the app:** they're on this phone only by design; signing in is how they're backed up. The server side built in milestone (b) (`/api/v1/guest/*`, the device secret, server-side `move-to-account`) was removed on 2026-12-01: guest notes are phone-only. The web's guests use server actions, not `/api/v1`.
- **Builds:** a release APK built locally with Gradle in WSL (`npm run mobile:apk:prod`, JS embedded, signed with a local keystore) uses the production config; sync simply queues until `/api/v1` is deployed. See `apps/mobile/README.md`.

## 0. What changed from mobile-readiness.md

| Readiness doc said | This plan | Why |
|---|---|---|
| Decision 1: mobile guest notes are device-only SQLite, with no Redis API for mobile | ~~Guests use the Valkey API like the web~~ **Back to device-only (2026-12-01, "Standalone" above):** local notes are SQLite on the device, no Valkey, no API; signing in moves them into the account | The app must work on the phone alone, offline-first; signing in is how notes get synced and backed up |
| Group (a): signed-in note CRUD calls Supabase directly under RLS | **Note content writes go through a bearer-authed API**, not direct table writes. Reads, and simple field writes that RLS already guards, can still go direct | The CAS write, conflicted copies, the Yjs doc merge (`backgroundCollabWrite`), the collab-doc lifecycle (`afterOwnerContentSave`) and the shrink snapshot (`snapshotIfMajorShrink`) are server **code** in `src/app/actions/supabaseActions.ts`, and some of it uses the service role (`note_ydoc` has no RLS policies). A client writing the `notes` table directly would skip all of it |
| Decision 2: one `subscriptions` row, widen `plan_source`, add generic external-id columns | Keep the one resolved row as the **read** path, but add a **per-source table** (`subscription_sources`) that records each source's own state. The resolved row is computed from it | "Transfer on lapse" needs to know, at the moment one source lapses, whether another source is still active. With one row there is nowhere to store the second source's state (see [§5](#5-payments)) |

The rest of the readiness doc still holds: Milkdown in a WebView (Decision 3), bearer-token API for group (b), the sync-core extraction, and the store requirements.

**The readiness gate has not been passed.** From git history: Playwright exists and covers many flows, B7/B8/E1/C10–C12 are done, but the yjs private-channel migration, tier enforcement in the DB, the `plan_source` widening and the sync-core extraction have no commits. [§7](#7-milestones) lists, per milestone, which of these it needs, so mobile work can start before the whole gate is closed. Whether to do that is open question Q1.

---

## Architecture at a glance

```
┌──────────────────────── apps/mobile (Expo, dev build) ────────────────────────┐
│ Native UI (React Native): lists, notebooks, tags, search, share, history,     │
│ settings, paywall, account switcher, lock screen                               │
│                                                                                │
│  SyncController (packages/core) ── adapters: SQLite LocalStore + Outbox,       │
│     │                               NetInfo, AppState, in-process mutex,       │
│     │                               Supabase Realtime, HTTP Backend            │
│     │                                                                          │
│  ┌──┴── bridge (postMessage, typed) ──┐                                        │
│  │ WebView: packages/editor-web       │ Milkdown + markdown-io + y-prosemirror │
│  │ (same editor code as the website)  │ + Yjs provider (Realtime, JWT from RN) │
│  └────────────────────────────────────┘                                        │
└────────────────────────────────────────────────────────────────────────────────┘
        │ supabase-js (auth, RLS reads, Realtime)        │ HTTPS, Authorization: Bearer
        ▼                                                ▼
   Supabase (Postgres + RLS + Realtime)        Next.js /api/v1/*  ── same lib code as the
                                               server actions ── Valkey (guests), R2,
                                               RevenueCat + Stripe webhooks
```

---

## 1. Repo setup

### Recommendation: monorepo, web app stays where it is

Add npm workspaces to the existing repo. Don't move the Next app on day one.

```
/                      ← the Next.js web app, unchanged location (root package.json gains "workspaces")
packages/core/         ← pure TS: types, sync rules, queue rules, plan rules, markdown helpers
packages/api-client/   ← typed client for /api/v1/* (fetch + bearer), used by mobile; web can adopt later
packages/editor-web/   ← the Milkdown editor bundle the WebView loads (built with Vite to one HTML file)
apps/mobile/           ← Expo app
```

**Why a monorepo, not a separate repo**

- The sync rules are where data loss lives. A fix to `reconcileNotes` or the background-write decision has to reach both clients in the same commit, with the same tests. With two repos that becomes "publish a package, bump it in the other repo", and the clients drift.
- The `/api/v1/*` handlers, their request/response types and the mobile client change together. One PR, one CI run.
- The existing Vitest suite runs over `packages/core` once, for both clients.
- The editor is literally the same code. `packages/editor-web` is the web's `milkdown-editor.tsx` plus `markdown-io.ts`, built for the WebView.

**Monorepo costs to plan for**

- Two React versions: the web is on React 19.0.x; the Expo SDK pins its own React and React Native. npm hoisting can put the wrong one in front of Metro or Next. Mitigation: keep `react` out of `packages/*` dependencies (peer deps only), pin the versions in each app, and add a CI check that `apps/mobile` resolves exactly one React. If that fights us, switching to pnpm (strict, per-package `node_modules`) is the fallback. Open question Q2.
- Path aliases: the web imports `@/utils/...`. Code moved into `packages/core` must use relative imports or `@justnoted/core/...`; the web keeps working through re-export shims at the old paths during the move, so the extraction is one PR per module and each one is green on its own.
- Coolify deploy: the web is deployed by Coolify, which auto-deploys `main`. The root stays the web app, so the build itself doesn't change. Every push to `main` deploys the web, including commits that only touch `apps/mobile`; those redeploys are harmless, just extra builds.

### What moves into `packages/core` (shared, verbatim or nearly)

Each of these is already pure TS with a test beside it unless noted.

| Area | Files | Notes |
|---|---|---|
| Types | `src/types/combined-notes.ts`, `notebook.ts`, `tag.ts`, `subscription.ts`, `database.types.ts` | `combined-notes.ts` keeps `NoteSource = "redis" \| "supabase"` (guests are `redis` on mobile too) |
| Write decisions | `src/utils/version-resolve.ts` (`resolveWrite`, `baseAfterIncoming`), `src/utils/background-conflict.ts` | Server and both clients use the same decision |
| Load / reconcile | `src/utils/notes-merge.ts` (`reconcileNotes`, `keepChangesMadeDuringLoad`, `protectUnsyncedLocal`) | "Empty server never clobbers local; conflict makes a conflicted copy" |
| Editor save rules | `src/utils/editor-save-decision.ts` (`decideEditorChange`, `localEditForReturn`) | `isEditingInputEvent` goes with the editor bundle (it reads DOM events) |
| Takeover | `src/utils/takeover.ts` | No tabs on mobile, but the same rule covers "the WebView died and came back" (see §3) |
| Queue rules | `src/utils/offline-queue-guard.ts` (`shouldSyncOp`, `legacyOpOwner`, `removedAccountIds`, …) | `deviceUserId()` reads localStorage: becomes an injected function |
| Queue dedup/collapse + backoff | **To extract** from `src/utils/offline-queue.ts` (1,297 lines, IndexedDB and server actions mixed in) | The biggest piece of extraction work. The op types (`QueuedUpdateOp` etc.) move as they are |
| Pending deletes | Pure helpers in `src/utils/pending-deletes.ts` (`hidePendingDeletes`, `settlePendingDeletes`, `RESEND_GRACE_MS`) | The IndexedDB half stays on the web |
| Content helpers | `src/utils/notes-utils.ts`, `empty-line-marker.ts`, `src/lib/content-shrink.ts`, `src/lib/collab-guard.ts`, `src/utils/collab-doc.ts` (needs `yjs`, fine in RN) | |
| Lists | `src/lib/filter-notes.ts`, `src/utils/notebook-tree.ts`, `src/utils/shared-active.ts`, `src/utils/format-date.ts`, `src/utils/word-count.ts` | Search on the web is client-side over the loaded notes (`filter-notes.ts`), so search ports for free |
| Plans | `src/lib/plans.ts`, the pure part of `src/lib/subscription.ts` (`resolvePlanTier`, `billingStateFor`, `getLimits`) | |
| Text tools | `src/lib/text-tools/*` except `platform.ts` | Only if the Tools pages are in v1 parity (Q3) |
| Roadmap tabs | `src/utils/roadmap-tabs.ts` (`defaultRoadmapTab`, `nextTabIndex`, `panelIndexAt`) | The phone tab bar's rules, shared so both open on the same list (Q3, milestone d) |
| Markdown I/O | `cleanCorruptedMarkdown` and the empty-line handling from `src/components/editor/markdown-io.ts` | The rest of `markdown-io.ts` imports Milkdown, so it lives in `packages/editor-web` |

New in `packages/core`: a framework-free `SyncController` behind the adapter interfaces the readiness doc proposed (`LocalStore`, `Outbox`, `PendingDeletes`, `Mutex`, `NetworkMonitor`, `AppLifecycle`, `RealtimeSource`, `Backend`). The web adopts it first, wrapping its existing IndexedDB code, to prove the extraction before mobile depends on it.

### What is shared but runs in the WebView, not in RN

`packages/editor-web`: `milkdown-editor.tsx`, `markdown-io.ts`, `highlight-plugin.ts`, `slash-menu.tsx`, `link-popover.tsx`, `use-format-commands.tsx`, `src/lib/yjs-supabase-provider.ts` (with the Supabase client and `window` listeners injected), `seedCollabDoc`. React DOM runs inside the WebView, so these keep working.

### `packages/api-client`

Typed functions for every `/api/v1/*` endpoint (§3, §4, §5), sending `Authorization: Bearer <access token>` for accounts and the guest id header for guests. Request and response types are shared with the route handlers.

### What must be rebuilt for mobile

- **All UI** outside the editor: notes list and swipe actions, notebooks grid and tree, tags, search, shared-notes lists, share dialog, version history, trash, notifications inbox, collab chat, settings, account menu and switcher, paywall, onboarding, recovery-key screens. Native components, using the redesign tokens (`docs/redesign/PLAN.md`) translated into a RN theme.
- **Storage adapters:** SQLite `LocalStore`, `Outbox`, `PendingDeletes` (replacing `notes-idb-cache.ts`, `offline-queue.ts`'s IndexedDB half, `pending-deletes.ts`'s IndexedDB half).
- **Lifecycle:** AppState and NetInfo instead of `pagehide`/`visibilitychange`/`online`; no `cross-tab.ts`, `leave-handoff.ts` or `leave-save.ts` (keepalive) equivalents (§3 says what replaces them).
- **Auth:** OTP screens, session storage, multi-account storage (`src/utils/accounts.ts` uses localStorage and a full reload).
- **Server side:** `/api/v1/*` route handlers. The server-action bodies are refactored into `lib` functions that take `(supabase, userId)`, so the server action and the route handler call the same function. Neither client gets its own copy of the write logic.
- **Not portable at all** (per the readiness doc): `sanitize.ts` (DOMPurify), `html-to-markdown.ts` (turndown), `toc-parser.ts` (DOMParser). If mobile needs any of these (pasting HTML into a note, export to PDF), it runs inside the WebView or on the server.

---

## 2. Editor

### Options

- **A. The existing Milkdown/ProseMirror editor in a WebView**, with native screens around it and a native formatting bar above the keyboard. (Readiness doc Decision 3.)
- **B. A native markdown editor**: a `TextInput` with live markdown styling (e.g. `@expensify/react-native-live-markdown`) or a native rich-text component.
- For reference: the popular RN "rich editors" (10tap-editor, TenTap, etc.) are themselves ProseMirror/TipTap in a WebView. There is no mature truly-native rich editor with a Yjs binding.

### Comparison

| | A. Milkdown in WebView | B. Native markdown editor |
|---|---|---|
| **Markdown fidelity** | Identical to the web: the same parser, serializer, `markdown-io.ts` options, empty-line markers and round-trip tests (`markdown-io.test.ts`, `e2e/markdown-roundtrip.spec.ts`). Opening a note on the phone can't rewrite it | The text is the markdown, so no round-trip loss for plain text. But it is **a different editor from the web**: tables, task lists, nested lists and empty-line handling look different, and the web's Milkdown will re-serialise what the phone wrote. Every difference is a "opening the note on the web changed it" bug |
| **Yjs collab** | Works as shipped: `@milkdown/plugin-collab` + `y-prosemirror`, relative positions for chat anchors, awareness cursors. Same doc format (`COLLAB_FRAGMENT = "prosemirror"`) as the web | No binding exists. A `TextInput` can be bound to a `Y.Text`, but the web's doc is a ProseMirror `XmlFragment`, not text: **the phone and the web could not edit the same note together** without rebuilding collab on both. Chat anchors break |
| **Typing feel** | Good on iOS (WKWebView `contenteditable`). Android needs testing: ProseMirror plus Gboard/Samsung keyboard composition has known rough edges (autocorrect replacing a word, Backspace at a node boundary). Prototype first | Best: native caret, selection handles, autocorrect, dictation, all reliable |
| **Keyboard handling** | Work to do: keep the caret above the keyboard, no layout jump on open, native formatting bar above the keyboard (`react-native-keyboard-controller`), hide the iOS WebView accessory bar, long-press menus. All solvable, all need on-device testing | Mostly free with `KeyboardAvoidingView`/keyboard-controller |
| **Effort** | Medium. The editor exists; the work is the bridge, keyboard and scroll behaviour, and the WebView bundle | Large: a new editor, plus a new collab model on both clients, plus a fidelity test suite against Milkdown, and it still loses anchors |
| **Risk** | WebView memory, WebView process killed in the background (handled, §3), first-open flash | Permanent divergence between two editors |

### Recommendation: A, Milkdown in a WebView

v1 requires live collaboration with the web, and only option A gives that without rebuilding collab. It is also the only option where a note means the same thing on both clients.

**Design**

- `packages/editor-web` builds to one self-contained HTML file, bundled into the app (no network load, no white flash). Background colour and fonts match the native theme before first paint.
- **Bridge** (typed messages, both directions, versioned):
  - RN → editor: `load {noteId, markdown, readOnly, collab?: {roomKey, accessToken, ydocState?}}`, `command {bold|heading|…}`, `flush`, `setToken`, `theme`.
  - Editor → RN: `change {markdown, collabState?}`, `inputSeen` (for `decideEditorChange`), `selection {marks}` (to light up toolbar buttons), `collabState {connecting|live|locked}`, `flushed`, `height`/`caret` hints.
- `decideEditorChange` runs in RN (it is in `packages/core`), fed by the editor's `inputSeen` messages, so "opening a note is never an edit" holds exactly as on the web.
- Each change is posted to RN within ~250 ms (not the web's 2 s save debounce). RN writes it to SQLite at once and runs the network save on its own debounce. The WebView therefore never holds the only copy for long (see §3).
- **Collab inside the WebView:** the Yjs doc and the Supabase Realtime provider live in the WebView (where `y-prosemirror` is). RN passes the access token at load and on every refresh (`setToken`). The editor posts the doc state with each change, so the outbox can carry `collabState` exactly as the web queue does.
- Formatting bar: native, above the keyboard, sending `command` messages.

**Prototype gate (before milestone b ends):** a long note on a real iPhone and a real Android phone with Gboard and Samsung Keyboard: keyboard never covers the caret; no jump when the keyboard opens; only the note scrolls; selection and long-press menus; autocorrect and dictation; Backspace across list items and headings; no white flash; fonts match. If Android typing fails this and can't be fixed in about a week, stop and reopen the editor decision (Q4) before building on it.

---

## 3. Local storage and sync

### Storage layout

- **`expo-sqlite`** (or `op-sqlite` if write latency on Android is a problem; both have synchronous APIs, which matters for the write-ahead below).
- **One database file per account, plus one for local notes:** `guest.db` (the name kept from before the standalone change, so existing local notes carry over; device-only: no outbox or pending deletes are used in it), `acct-<supabase user id>.db`. Each holds `notes`, `outbox`, `pending_deletes`, `notebooks`, `tags`, `note_tags`, `collab_docs`, `meta`. A queued op can't be sent under the wrong account because the controller only ever opens the outbox of the signed-in account. This is the B7 guard made structural; `shouldSyncOp` still runs as a second check.
- Small settings (theme, last place per account, lock settings) in `expo-secure-store` or MMKV, keyed per account like `account-place.ts`.
- Sessions and the guest id in `expo-secure-store` (Keychain / Android Keystore). Note: SecureStore warns above ~2 KB per value, and a Supabase session can exceed that. Store an encryption key in SecureStore and the session ciphertext in MMKV/SQLite (the standard Supabase-on-Expo pattern).

### Web guarantee → native equivalent

| Web guarantee | Web today | Native equivalent | One-to-one? |
|---|---|---|---|
| **Local-first saves** (text is safe before the network) | Write-ahead to the IndexedDB cache, `localEdit` mark (`saveLocalEditNow`, `notes-idb-cache.ts`) | Every editor `change` is written synchronously to SQLite `notes` with `local_edit` set, before any network call | Yes, and stronger: SQLite commits are durable without the browser's transaction-commit uncertainty |
| **Offline queue** with dedup, collapse, backoff, "sync problem" after N retries | `offline-queue.ts` on IndexedDB | SQLite `outbox(id, note_id, type, payload_json, base_version, copy_id, collab_state, queued_at, retry_count, last_attempt)` with an index on `note_id`. Dedup/collapse/backoff from `packages/core` | Yes |
| **CAS with `baseVersion`** | Client sends the base version; `updateNote` writes only `where version = base` | Same: `packages/api-client` sends `baseVersion`; the `/api/v1/notes/:id` handler calls the same server function | Yes (server-side, unchanged) |
| **Conflicted copies** (background writes never overwrite; stable `copyId`) | `backgroundCasWrite`, `decideBackgroundWrite`, copy id fixed at enqueue | Same. The outbox assigns `copyId` at enqueue, so retries make at most one copy | Yes |
| **Load-time reconcile** (empty server never clobbers local, `protectUnsyncedLocal`) | `reconcileNotes` at boot and on refresh | Same function, run at launch, on foreground and on reconnect | Yes |
| **"Open never edits"** | `decideEditorChange` + `inputSeen` | Same, with the WebView reporting input events (§2) | Yes |
| **Pending deletes** (no ghost notes; durable across reload; resend after grace) | `pending-deletes.ts`, own IndexedDB DB | SQLite `pending_deletes` per account DB; same pure helpers | Yes |
| **Safe sign-out** (involuntary keeps everything parked; chosen sign-out drains first; "Sign out anyway" second step) | `sign-out.ts` | Same flow. "Flush open editors" = send `flush` over the bridge and wait for `flushed`. Parked data = the account's DB file stays on disk, unopened, until the account signs in again | Yes. Offline sign-out is simpler: `supabase.auth.signOut({scope: "local"})` needs no cookie trick |
| **Multi-account** (up to 5, switch without losing work, per-account place) | `accounts.ts` stores tokens in localStorage; switching swaps the session and reloads the page | Tokens in secure storage; switching = flush editor, drain current outbox (bounded), stop the controller, `setSession` to the new account, open its DB, start a new controller. No reload | Yes, and faster. Q5: allow switching offline when the target's access token is still valid? |
| **Removed-account notes** (parked entries of accounts no longer on the device) | `removedAccountIds`, Settings section | A DB file whose account isn't in the account list = removed-account notes. Same Settings section, same "discard" choice | Yes |
| **Shared-note merge** (queued edits on collab notes carry Yjs state; server merges, no conflicted copy) | `QueuedUpdateOp.collabState`, `backgroundCollabWrite`, `mergeCollabState` | The editor posts `collabState` with each change; the outbox stores it; replay sends it to the same endpoint. The doc state is also kept in SQLite `collab_docs` so a collab note opens offline | Yes |
| **Collab offline** | Local Yjs doc accumulates; full state exchanged on reconnect | Same, inside the WebView; `collab_docs` persists the doc between launches | Yes |
| **Save on leave** (tab closing) | `pagehide` + `fetch(keepalive)` to `/api/notes/leave-save`, plus BroadcastChannel handoff | `AppState` → `background`: `flush` the editor, write SQLite, start the network save inside a background task (`expo-background-task` / iOS background time). If the OS ends it, the outbox entry is already written and replays on the next launch | **Not one-to-one** (see below) |
| **Cross-tab** (BroadcastChannel, Web Locks, takeover, leave-handoff) | `cross-tab.ts`, `leave-handoff.ts`, `takeover.ts` | One app process: an in-process mutex replaces Web Locks; there is nothing to broadcast to. `takeover.ts` is reused for the WebView restarting (below) | Not needed, except as noted |
| **Online/offline detection** | `navigator.onLine`, `online` event | `@react-native-community/netinfo` (`isInternetReachable`) | Yes |
| **Refresh while visible** | 12 s poll (`VISIBLE_REFRESH_INTERVAL`) + `postgres_changes` on `notes` + `visibilitychange` | Same poll and Realtime while the app is in the foreground; reconcile on every return to the foreground | Foreground only (below) |
| **Guest notes** | Valkey via server actions keyed by `notes_user_id`; revision counter poll (`/api/notes-revision`) | **Local notes, device only** (standalone): SQLite `guest.db`, no network at all, no guest id; moved into the account on sign-in | **No, by design**: they don't sync; signing in moves them into the account, which does |
| **Legacy-cache migration** (`legacy-cache.ts`, untagged queue ops) | Upgrades old browser data | Not needed: no old mobile data exists | n/a |

### What can't be matched one-to-one

1. **Save after the app is killed.** A browser gives `pagehide` one synchronous turn and keepalive requests outlive the tab. iOS and Android give a backgrounded app a few seconds at best, and a swipe-kill gives nothing. Mitigation: the text is already in SQLite within ~250 ms of typing, and the outbox entry replays on the next launch. What's lost is only *when* it reaches the server, not the text. Consequence to accept: a note typed on the phone and the app killed straight away won't appear on the web until the phone app is opened again.
2. **The WebView can die on its own.** iOS kills the WKWebView content process under memory pressure, often while the app is in the background. Anything typed but not yet posted over the bridge is lost (at most ~250 ms of typing). Mitigation: handle `onContentProcessDidTerminate` (iOS) / `onRenderProcessGone` (Android) by reloading the editor from SQLite; if SQLite has unsynced text, apply the `takeover.ts` rules. Covered by a dedicated test in milestone (c).
3. **No background sync.** The web syncs while a tab is open, even unfocused. A phone app syncs only in the foreground. Background fetch on both OSs is opportunistic (minutes to hours, maybe never). A silent push on note changes could wake the app, but that is extra work, not v1 (Q6). Consequence: the notes list may be minutes or hours stale when the app opens, and is reconciled at once.
4. **Realtime drops when backgrounded.** Supabase Realtime sockets close when the app is suspended. On foreground: reconnect, rejoin `yjs:` rooms, request a full sync, then reconcile. Same code paths as the web's network-loss recovery, triggered by AppState instead.
5. **A second process in v1: the share extension.** The iOS share extension (and widgets later) is a separate process. It must not open the account DB. It writes the shared text into an App Group inbox file; the app imports it into a new note on launch. Android's share intent opens the app itself, so no inbox is needed there.
6. **Guest identity reach.** The web guest id is per browser; on iOS the Keychain survives an app delete and reinstall (Android's Keystore doesn't). So an iOS guest reinstalling gets their guest notes back without the recovery key, and an Android guest doesn't. Q7: keep that difference, or store the guest id somewhere that's cleared on uninstall on iOS too?

### Server endpoints needed (`/api/v1/*`, bearer auth)

Refactor each server action's body into a function taking `(supabase, userId, input)`; the server action and the route handler both call it.

- Notes: `GET /notes` (list, or read direct under RLS), `POST /notes` (create), `PATCH /notes/:id` (content: CAS / background / projection / collabState), `PATCH /notes/:id/fields` (title, pin, privacy, collapsed, order, notebook), `DELETE /notes/:id`, `POST /notes/:id/restore`, trash.
- Collab: `GET/POST /collab/:target` (load and merge the Yjs doc; wraps `loadCollabState`/`saveCollabState`).
- Guests: none. The `/api/v1/guest/*` routes built in milestone (b) were removed on 2026-12-01 (guest notes are phone-only since the standalone change).
- Sharing, chat, notifications, versions, export, R2 upload signing, account deletion, billing status/sync (§5), app config (§5 switch).
- Roadmap (milestone d): `GET /roadmap/votes` (the signed-in caller's voted item ids; `roadmap_votes` is service-role only), `POST /roadmap/:id/vote` (toggle, returns `{voted, count}`), `POST /roadmap/suggestions` (`{title, body, category}`). The items themselves are read directly under RLS ("Public can read published roadmap items"). The bodies of `getRoadmap`/`toggleVote`/`submitSuggestion` in `src/app/actions/roadmapActions.ts` move to `lib/roadmap-service.ts`, taking the voter (`{userId}` or the web's guest `{voterKey}` cookie) as a parameter, so the web keeps its cookie voting and the API uses the bearer user.
- Every handler: rate-limited, and checks `Origin`-free bearer auth (the cookie routes keep their existing `Origin` checks, e.g. `leave-save`).

---

## 4. Auth

### Email OTP

- Same Supabase project and the same `signInWithOtp` / `verifyOtp` calls as `src/app/get-access/actions.ts`, called from the app with supabase-js. **The app uses the 6-digit code only**, not the magic link, so v1 needs no universal-link setup for sign-in. Check that the Resend auth-email templates (`src/utils/email/templates/auth-emails.ts`) always include the code.
- No `emailRedirectTo` from the app. (Later: a universal link `https://justnoted.app/auth/confirm` that opens the app is possible, with Associated Domains and `assetlinks.json`.)
- **Captcha:** the web passes a Turnstile `captchaToken`. If Supabase's captcha protection is on for the project, the app must pass one too: either Turnstile in a small WebView on the sign-in screen, or a server endpoint that sends the OTP after verifying App Attest (iOS) / Play Integrity (Android). Q8.
- Session: supabase-js with the secure storage adapter (§3), `autoRefreshToken` on, `startAutoRefresh()`/`stopAutoRefresh()` on AppState changes (the documented RN pattern).
- Apple: email OTP only, so Sign in with Apple is not required. Adding Google sign-in later would make it required.

### Account switching

- Up to 5 accounts (`MAX_ACCOUNTS`), each `{id, email, handle, displayName, avatarUrl, encrypted session}` in secure storage.
- Switch = the safe sequence in §3 (flush, drain bounded, stop controller, `setSession`, open that account's DB, start controller, reopen its place). The "Switching to <name>…" screen stays until the new account's list and last note load, as on the web.
- RevenueCat: `Purchases.logIn(newUserId)` on every switch, so a purchase is always attributed to the visible account (§5).
- A session that can't refresh marks the account `sessionValid: false` and asks for a new code; its DB stays parked.

### Local notes (no account)

- **Standalone (2026-12-01, final design):** with no account the app is fully usable: notes are stored in SQLite (`guest.db`) on the device only and never leave it. No guest id, no Valkey, no API calls, no captcha; nothing on launch needs the network. Deleting a local note removes it (no Trash, as for web guests). Uninstalling the app deletes them.
- **Said plainly:** a one-time notice on first launch, a line at the top of the notes list (with "Sign in", or "Move N notes to my account" once signed in) and the Local notes section in Settings: *"Notes without an account are saved only on this phone. Sign in to sync and back them up."*
- Local notes and an account coexist: a signed-in user still sees their remaining local notes, marked "Local"; new notes go to the account.
- **Moving them into the account** (`apps/mobile/src/sync/move-local.ts`): offered once right after signing in, and available from the list, Settings and each local note's menu. On the phone: same ids, written to the account's SQLite, queued as creates, local copies removed; works offline; repeating it is harmless.

### Guests (Valkey): superseded 2026-12-01

The earlier design (guest id in secure storage, Valkey sync through `/api/v1/guest/*`, recovery key, "Move all my local notes" after first sign-in) is superseded by the standalone decision above. The `/api/v1/guest/*` server side was removed on 2026-12-01.

---

## 5. Payments

### Products and prices

| Store | Product setup | Price |
|---|---|---|
| App Store | One subscription group "Scribe" with two auto-renewing subscriptions: `scribe_monthly`, `scribe_yearly` (same level, so switching between them is an upgrade/crossgrade Apple handles) | Nearest AUD price points to A$7 / A$70. Expect **A$6.99 / A$69.99**; check the exact points in App Store Connect (Apple's AUD points include GST). Let Apple equalise other storefronts from AUD, or set USD by hand (Q10) |
| Google Play | One subscription `scribe` with two base plans: `monthly`, `yearly` | **A$6.99 / A$69.99** (decided 2026-12-04: the same as the App Store; Stripe stays A$7 / A$70 on the web) |
| RevenueCat | One entitlement `scribe`, attached to all three products; one offering `default` with monthly and yearly packages | |

- **Small-business rates:** enrol in the App Store Small Business Program (15% while proceeds stay under US$1M/year) and Google Play's 15% tier (needs the developer account linked in Play Console's account groups). Auto-renewing subscriptions are 15% on Play regardless.
- **GST (unconfirmed):** Apple and Google are generally the deemed suppliers for GST on app sales to Australian customers, collecting and remitting it themselves. **But Apple may require a GST-registered ABN to sign the Paid Apps Agreement** (to be confirmed when you sign it; Q20), and if you register, GST may then apply to your web sales and how store proceeds are treated needs your accountant's view. Don't rely on "no GST on store sales" until that's confirmed. What you net per month, roughly: web A$7 via Stripe ≈ A$6.58 (domestic card fees, no GST charged); App Store A$6.99 → ex-GST A$6.35 → after 15% ≈ **A$5.40**; Play A$7.00 → ≈ **A$5.41**. (Check the fee rates; the gap between web and store is the point. The web figure changes if you register for GST: A$7 incl. GST is A$6.36 ex-GST before Stripe fees.)
- Intro offers / free trials: none planned. Q11.

### Identity

- RevenueCat `app_user_id` = the Supabase user id. `Purchases.configure` with no user at launch; `Purchases.logIn(userId)` after sign-in and on every account switch; `Purchases.logOut()` on sign-out.
- **Guests can't buy.** The paywall asks a guest to sign in first. An anonymous RevenueCat user must never own Scribe, or it can't reach the account.
- RevenueCat project setting "restore behaviour": choose between "transfer to the new app user" (a store subscription follows whichever JustNoted account restored it last) and "keep with the original app user" (restoring on another account fails with a message). Q12. Recommend **keep with original**: it matches "one account, one plan" and stops one store subscription unlocking several accounts.

### Schema change (replaces readiness doc §d)

```sql
-- One row per user per source. Each webhook only ever writes its own source's row.
create table subscription_sources (
  user_id        uuid references auth.users on delete cascade,
  source         text check (source in ('stripe','manual','app_store','play_store')),
  tier           text not null,           -- 'draft' | 'scribe'
  status         text not null,           -- source's own status, normalised (below)
  period_end     timestamptz,
  will_renew     boolean,
  external_customer_id     text,          -- stripe customer / RC app user id
  external_subscription_id text,          -- stripe sub id / store original transaction id / purchase token
  product_id     text,                    -- stripe price id / store product id
  comp_until     timestamptz,             -- manual only
  updated_at     timestamptz not null default now(),
  primary key (user_id, source)
);
-- RLS: owner can select own rows; writes service-role only.
```

- `subscriptions` stays as the one row every gate reads (`resolvePlanTier`, `getUserTier`, `ownerCanCollaborate` unchanged in shape). Its `plan_source` CHECK widens to include `app_store` and `play_store`.
- `recomputeSubscription(userId)` (one function, unit-tested against `fake-supabase.testutil.ts`) runs after every write to `subscription_sources`:
  1. Active sources = manual with `tier='scribe'` and comp not passed; stripe with `active|trialing`; store with an active entitlement (RevenueCat counts billing-grace periods as active).
  2. If the current owner (`subscriptions.plan_source`) is still active → keep it as owner; refresh its fields only.
  3. Else if another source is active → **transfer ownership** to it (priority: manual, then the one with the latest `period_end`). Tier stays `scribe`.
  4. Else → `tier='draft'`, owner stays the last source (so "Manage billing" still points somewhere sensible).
- This is how "no plan ever downgrades another source" holds: a webhook can only change its own source's row, and the resolved row drops to Draft only when **no** source is active.
- The existing Stripe webhook (`src/lib/stripe-webhook.ts`) changes from writing `subscriptions` directly to writing `subscription_sources(source='stripe')` then calling `recomputeSubscription`. Its current guards (never take over manual with a non-Scribe price, update/delete only touch Stripe rows) become properties of the recompute. Admin's `grantManualScribe` writes the `manual` source row the same way.
- Backfill: one `subscription_sources` row per existing `subscriptions` row, from its `plan_source`. Recompute must produce the current row unchanged for every existing user; that is the migration's test.
- Tests to add (from the readiness doc, still the right cases): owner lapses with another source active → ownership transfers, stays Scribe; owner lapses with nothing else → Draft; a non-owning source's event → its source row changes, the resolved row doesn't; manual + store both active, manual removed → store takes over.

### Server-side receipt checks

- RevenueCat validates receipts with Apple (App Store Server API, Server Notifications V2 pointed at RevenueCat) and Google (Play Developer API, Real-time Developer Notifications via Pub/Sub to RevenueCat). We don't parse receipts ourselves.
- **Webhook** `POST /api/webhooks/revenuecat`: checks the shared `Authorization` secret, then **ignores the event body's state and fetches the subscriber from RevenueCat's REST API** (`GET /subscribers/{app_user_id}`). That makes handling order-independent and idempotent: a late or duplicate event just re-reads the truth. Writes the `app_store`/`play_store` source row, recomputes, logs the event id.
- **Sync endpoint** `POST /api/v1/billing/sync`: called by the app right after a purchase or restore. Does the same fetch-and-recompute, so the user sees Scribe at once instead of waiting for the webhook.
- **Paywall guard** `GET /api/v1/billing/status`: the server's resolved tier and owner. The app checks it before showing any purchase button. The web's `createScribeCheckout` already refuses anyone who has Scribe; it keeps doing that, now including store-owned plans.

### Double billing

- App → web: blocked by the web checkout guard (above).
- Web → app: blocked by the paywall guard; a Stripe or manual Scribe user sees "You have Scribe" and no buy button.
- Same account, two stores (bought on iPhone, then opens Android): Android sees Scribe from `app_store` and shows no buy button.
- The one gap a guard can't close: someone already subscribed through the App Store with one Apple ID, signed into a second JustNoted account, restoring there. The restore-behaviour setting (Q12) decides what happens; with "keep with original" it's refused with a clear message.
- If two sources do end up active (race, or a manual grant on top of a store plan), the user is being billed by a store while also comped. Recompute keeps them Scribe; an admin alert fires so you can tell them to cancel one. A store subscription can't be cancelled by us.

### Restore purchases

- A "Restore purchases" button on the paywall and in Settings (Apple requires one). `Purchases.restorePurchases()` → `POST /billing/sync` → refresh the UI. Clear messages for "nothing to restore" and "this subscription belongs to another JustNoted account" (Q12).

### What each kind of subscriber sees in the app

| Plan owner | Plan screen shows | "Manage" goes to |
|---|---|---|
| App Store | Scribe, monthly/yearly, renews/ends date | iOS subscription settings (`Purchases.showManageSubscriptions()` / `itms-apps://apps.apple.com/account/subscriptions`) |
| Play Store | Same | Play subscription page for `scribe` (deep link with package and sku) |
| Stripe (web) | "Scribe. Billed through the JustNoted website." Renew date. **No price, no link, no button** outside the US storefront (see rules below) | Nothing in the app |
| Manual | "Scribe (complimentary)" and the comp end date if any | Nothing |
| Store plan, opened on the **web** | Settings shows "Billed through the App Store / Google Play", with instructions to manage it on the phone. No Stripe portal button (`billingStateFor` gains these sources) | — |

### Store rules on mentioning the website price

- **App Store (guideline 3.1.1 / 3.1.3):** outside the exceptions below, the app may not show the website's price, say it's cheaper on the web, or link or button to the web for buying. It **may** let a web subscriber use Scribe (3.1.3(b) "multiplatform services"), **provided Scribe is also sold by IAP in the app**.
- **US storefront:** since the April 2025 Epic v. Apple injunction, apps on the US storefront may include buttons and links to web purchase without Apple's commission. Check the current state before relying on it (it has been under appeal).
- **EU / Japan / South Korea:** separate entitlements and fees for linking out; not worth doing for v1.
- **Australia:** the Federal Court found against Apple and Google in Epic's Australian case (2025); remedies may change the rules here. Check at submission time (Q13).
- **Google Play:** no calls to action for buying outside Play in the app, except where Google's external-offers / user-choice programmes apply (US after the Epic v. Google ruling; check the current state). Using content bought elsewhere is allowed.
- **Account deletion:** the in-app deletion flow must tell a store subscriber that deleting the account doesn't cancel the store subscription, with the link to manage it. The web deletion path cancels Stripe; it can't cancel a store subscription.
- **Safe default for v1:** no web prices or links anywhere in the app, on any storefront. Revisit US linking later as a growth item.

### Switching in-app purchase on later (the ABN / GST question)

So the rest of the app ships even if the Paid Apps Agreement is blocked:

- RevenueCat SDK, products, paywall and webhook are built in milestone (f) as normal, behind a **server flag**: `GET /api/v1/config` returns `{ iap: { ios: bool, android: bool } }`. The app reads it at launch and caches it.
- **Flag off:** no paywall, no upgrade buttons, no Scribe prices, and no mention of buying anywhere. Draft-only features show as unavailable without a call to action. Existing Stripe/manual subscribers still get Scribe.
- **Store review risk with the flag off:** unlocking web-bought Scribe in an app that doesn't sell it via IAP relies on guideline **3.1.3(f) "free stand-alone apps"** (companion apps to a paid web service with no purchasing or calls to action in the app), not 3.1.3(b). Apple has accepted this for cloud-storage and notes services, but it's a judgement call by the reviewer (R5). Google Play allows consumption-only apps.
- **Flag on:** per platform, independently. iOS and Android can go live with IAP on different days if one store's agreement is ready first.
- Flipping the flag needs no app release, but the **products** must be approved by App Review first, and Apple won't take IAP products until the Paid Apps Agreement is active. So the sequence is: ship v1 with the flag off → agreement signed → submit the products for review with the next build (it already contains the paywall) → flip the flag. Google's equivalent is a payments profile on the Play account; its products can go live without a new build.

---

## 6. Native features in v1

| Feature | v1 | How |
|---|---|---|
| **Share into JustNoted** (text, links, from other apps) | Yes | iOS share extension (config plugin, e.g. `expo-share-intent`) writing to an App Group inbox (§3); Android `ACTION_SEND` intent filter. Creates a new note (cloud if signed in, else local); asks which notebook later, not in v1 |
| **Share out** (a note as text/markdown, a share link) | Yes | RN `Share` / `expo-sharing`. PDF export is generated in the WebView (where the web's export code can run) or by the server; Q14 |
| **Haptics** | Yes | `expo-haptics`: light on pin/unpin, swipe-action threshold, pull-to-refresh, toggles; success on purchase and on sync recovering; warning on a conflicted copy appearing. Respect the OS's haptics setting |
| **Biometric lock** | Yes | `expo-local-authentication` (Face ID / Touch ID / fingerprint), device passcode fallback. Off by default; settings: lock on launch, lock after 1/5/15 min in background. Blur the app-switcher snapshot when on. Works for guests. Background sync keeps running while locked. It's an access lock, not encryption: the SQLite files are protected by the OS's file protection, not by the lock (Q15: SQLCipher?) |
| **Open share links in the app** (`justnoted.app/n/...`) | Nice to have | Universal links / App Links; falls back to the web page if the app isn't installed |
| **Push notifications** (share invites, chat) | Q6 | Server-side notifications exist but are in-app only. Push needs `expo-notifications` token registration, a device-token table, and fan-out at the notification-creation points (`src/utils/notifications/create.ts`) |
| **Speak a note** | Yes, behind a server switch | Speech to text **on the phone only** (`expo-speech-recognition`, and on iOS 26+ Apple's SpeechTranscriber in `modules/jn-speech`; `apps/mobile/src/speak/`): the audio stays on the phone (the words are saved, synced and shared like any note text, and the sheet says where they go), works offline, free on every plan. A round mic in the rail, beside New note, makes a new note; a mic at the right end of the formatting bar, there whenever the text or the title is being edited, puts the words at the text's caret as one undo step, live notes included (bridge 9, `insertText`). 5 minutes per go. iPhone: a language iOS can recognise on the device; iOS 26+ uses SpeechTranscriber where the phone has it and its model, every other iPhone SFSpeechRecognizer held to on-device. Android: 13 or later with the system's on-device recogniser; otherwise a message says so, never a cloud service. Switch: `SPEAK_NOTE=1` on the server (`speakNote` in `GET /api/v1/config`, read at run time); always on in dev and local-stack builds |
| **Widgets** | Later | Needs a second process reading notes (App Group container); revisit after v1 |

### Speak a note: checks on a real phone

Only these need a person (the rest is tested). Use a build with the mic showing: `SPEAK_NOTE=1` on the server, or a dev / LAN build. Do them on one iPhone and one Android phone (13 or later).

0. **Where the microphones are** (0.5.17). One for a new note, in the rail next to +, and none on the notes panel or over its list. Open a note and tap in the text: the toolbar above the keyboard has the mic near its right end, just before the hide-keyboard button. Tap in the title: the toolbar is still there, formatting greyed out, and the mic puts the words in the text, not the title. With the keyboard down there's no toolbar.
1. **Airplane mode on.** Speak a note for a minute, with a few pauses for breath. The words appear as you speak; Stop makes a new note with all of them, and no stretch is missing or doubled.
   - **Doubling** (0.5.17, iPhone). Say one sentence, wait five seconds, Stop. Then one sentence, Pause, wait, Resume, another sentence, Stop. Each is there once. If one is doubled, note whether it was already doubled on the sheet before Stop, and which engine was used (next check).
   - **Engine** (0.5.17, iPhone). Settings › About, tap the version seven times: Testing › "Speak a note: speech engine" names the engine and the language (en-AU on a phone set to English (Australia)). On iOS 26+ it should say SpeechTranscriber. If it says the model isn't on the phone yet, open Speak a note once on Wi-Fi, give it a minute and look again: only that first go uses the older engine. Then compare accuracy with 0.5.16 on the same few sentences.
2. **Into a note.** Put the cursor mid-sentence, tap the mic in the formatting bar, speak, Stop. The words land at the cursor; one tap on Undo removes just them. Do it again while someone else types in the same shared note: there the sheet first says the words will be shared, and the microphone light stays off until you tap the round microphone.
3. **Pause** for ten seconds: the phone's microphone light goes off. Resume and carry on. Then take a phone call part-way: it pauses and the words are still there. Then press Home while it's listening: the light goes off straight away, and when you come back it stays off until you tap Resume.
4. **Let it run to 5:00.** A gentle warning shows at 4:30; it stops by itself and the words are saved.
5. **Permissions.** Read the wording of the first-time prompts (the iPhone microphone one doesn't mention speaking notes). Allow them: it starts listening by itself. Then on a fresh install refuse, check the message and its Open Settings button, allow it there, come back: it starts.
6. **Phone language** set to something other than English: it listens in that language, or offers the download (Android). Whenever the sheet listens in anything but the phone's own language and country it says so ("Listening in English (United States)").
7. **Sound afterwards.** Plug in or take out headphones part-way: it carries on, words kept. With music playing, speak a note: the music comes back, and a voice message in chat still plays out loud. On the iPhone, also close the sheet and straight away open it again, and once record a voice message in chat right after: neither is cut off.
8. **Old Android** (12 or earlier), if you have one: it says the phone can't do this offline, and nothing is recorded.
9. **Phone-only note.** Signed in, open a note kept only on this phone and tap the mic: the sheet says the words are saved only on this phone.

---

## 7. Milestones

Each ends with something you can test on your own iPhone and Android phone. Sizes are rough (S ≈ days, M ≈ 1–2 weeks, L ≈ 3+ weeks for one person).

**Before (a), one-off:** Apple Developer Program (A$149/yr), Google Play developer account (US$25), Expo/EAS account. Q16: personal or organisation Play account (affects (g), see R3).

### (a) Dev build with sign-in and a notes list (M)

- Monorepo workspaces; `apps/mobile` Expo app; EAS dev builds for both phones (iPhone registered for ad-hoc install; Android APK).
- `packages/core` started with the types and `filter-notes`/`notes-utils`.
- Email OTP sign-in, session in secure storage, sign-out (simple version).
- Notes list read straight from Supabase under RLS, sorted like the web, pull-to-refresh. Read-only note view (plain text is fine here).
- **Backend:** none (reads go direct).
- **Test on phone:** sign in with a code on both phones; see the same notes as the web, in the same order; kill and reopen, still signed in; sign out.

### (b) Editing with local save and sync (L)

- `packages/editor-web` WebView editor, the bridge, native formatting bar. **The editor prototype gate from §2 happens here.**
- SQLite per-account DB; write-ahead on every change; debounced save via `/api/v1/notes/:id` with CAS. Create, rename, pin, delete (with pending deletes), trash and restore.
- ~~Guests: guest id, `guest.db`, Valkey sync via `/api/v1/guest/*`, recovery key create/recover, move to account.~~ Built, then replaced by the standalone, offline-first decision (2026-12-01, final): local notes are device-only SQLite with a plain notice; signing in is optional, only adds sync (queued without a server or without `/api/v1`), and offers to move local notes into the account on the phone. No recovery key in the app.
- Realtime `postgres_changes` and the 12 s foreground poll; reconcile on launch and foreground.
- **Backend:** `/api/v1` scaffolding with bearer auth; server-action bodies refactored into shared functions for notes and guests; `packages/api-client`.
- **Test on phone:** edit on the phone, see it on the web within seconds, and the reverse. Open a note without typing: the web shows no "just now". Type and immediately background the app: the text is there on relaunch. With no network at all (airplane mode, no account): install, open, see the notice, write, edit, delete; everything works. Sign in: offered to move local notes; moved notes show in the account at once, and on the web once synced. Signed in, flight mode: edit, create, rename, delete; reconnect: it all syncs. Signed in against production before `/api/v1` is deployed: notes load, edits stay queued without "Sync problem" and nothing else breaks.

### (c) Offline and conflicts (M)

- Outbox with dedup/collapse/backoff from `packages/core` (the queue extraction happens here, and the web switches to it too).
- Conflicted copies; "sync problem" state; safe sign-out flow (drain, "Sign out anyway"); multi-account switching; removed-account notes.
- WebView-process-death recovery (§3).
- **Backend:** none new (background-write mode is on the notes endpoint already).
- **Status 2026-12-01: built** on `prelaunch/playwright-and-b7` (see `apps/mobile/README.md`, "Milestone (c)"). Differences from the text above: the app resolves a background conflict itself instead of using the endpoint's background-write mode (a plain CAS; on a 409 the server's note is kept and the queued text becomes the "(conflicted copy, <time>)" note, id fixed at enqueue, queued as a create in the same SQLite transaction), because the server's copy is always titled "conflicted copy" and a note trashed on the web while edited on the phone must come back as "(recovered)". Offline time never counts towards "Sync problem" (only failures while NetInfo reports a connection). The active account is the registry's, not the live session's, so an account's notes open offline even with an expired access token. A signed-out account's notes stay parked in its file (no "discard on sign-out"); Accounts → Signed-out accounts offers an explicit Discard.
- **Test on phone:** airplane mode, edit three notes, delete one, reconnect: all land, the deleted one never comes back. Edit the same note offline on the phone and online on the web: one conflicted copy, nothing lost. Sign out with unsynced edits offline: refused until "Sign out anyway". Two accounts on one phone: switch back and forth mid-edit, no note lands in the wrong account. Force-kill the WebView (Xcode debug, or a hidden dev menu action): text recovered.

### (d) Notebooks, tags, search, version history, roadmap (M) — DONE

- Notebooks (grid, tree, sub-notebooks, hidden, covers via R2 signing, word goals), tags, search (client-side, as on the web), version history (list, preview, restore through the editor so `inputSeen` fires), trash retention, export of a single note.
- **Roadmap (native screen, Q3):** opened from the rail (replacing the browser link milestone b shipped). The web's phone layout (`src/components/roadmap-view.tsx` below `lg`): the same four lists (Under review, Planned, In progress, Shipped) as full-width pages you swipe between (a horizontal pager), with the tab bar above showing each list's name and count; swiping moves the active tab, tapping a tab goes to its list. Opens on In progress, or the first list with items (`defaultRoadmapTab`, moved to `packages/core`). Items read from `roadmap_items` (published only, `sort_order`), each with its category badge, body and vote count. **Voting for signed-in users only** (the web also lets guests vote with a cookie; the app doesn't): a vote button that toggles, optimistic with the server's `{voted, count}` as the answer, a light haptic; guests see the counts and a "Sign in to vote" prompt. **"Suggest a feature"** (signed in): title, details, fix or feature, sent to `POST /api/v1/roadmap/suggestions`, which runs the same server logic as `submitSuggestion` (trimmed and length-capped, hidden as `under_review` until an admin approves it); the confirmation says so. Pull to refresh; works read-only offline from the last loaded board (cached in the account's or guest's SQLite `meta`).
- **Backend:** endpoints for any of these that use server-only code (cover upload signing, version restore, notebook cap), and the three roadmap endpoints (§3) on `lib/roadmap-service.ts`, shared with `roadmapActions.ts`. **Prerequisite: tier limits enforced in the DB** (readiness doc §c), since mobile reads/writes some of these tables directly.
- **Notebooks grid (the app; specified 2026-12-01, since docs/redesign/PLAN.md has no Stage 3b grid spec):** opens only from a grid button at the bottom of the Notebooks panel. The top level shows notebooks, then loose notes, with a "Notebooks only / Everything" toggle (remembered on the phone). Tapping a notebook shows its sub-notebooks and its notes at that level; Back returns to where you left off (same level and scroll position). Each level has a stats button (top right) opening a drawer from the right: words, notes, sub-notebooks, share of all notes, most active day, current and longest streak, last edited, created (`packages/core/src/notebook-stats.ts`).
- **The note's "…" menu:** version history, move to notebook, tags, pin, view Markdown source, note info (words, characters, created, edited), export as Markdown or plain text through the share sheet, move to my account (local notes), delete. Sharing joins in (e); PDF and print later (Q14).
- **Status 2026-12-01: built** on `prelaunch/playwright-and-b7`. Differences from the text above:
  - **Plan limits are enforced in the API, not the DB:** the app never writes `notebooks` directly any more; create/update/delete go through `/api/v1/notebooks` (`lib/notebooks-service.ts`, the same code as the web's server actions, Draft cap included, refused with a 403 `{limit, max}`). So the "tier limits in the DB" prerequisite isn't needed for (d). Tags stay direct under RLS (no server-side logic in `tagActions.ts` beyond the 1–50 character name check, which the app repeats).
  - **Moving a note between notebooks** is a queued field write (`notebookId` on `PATCH /notes/:id/fields`), so it works offline. Notebook and tag changes need a connection and say so.
  - **Version history:** the phone snapshots a note after a confirmed save at most every 5 minutes, as the web does (`POST /notes/:id/versions`); list via `GET /notes/:id/versions` (the plan's cap and Scribe-only range filter); restore goes through the editor (`replaceContent`: input reported, then a change), so it saves like typing.
  - **Trash** comes back from `GET /notes/trash` already filtered by the account's retention window (`recoverableTrash`, shared with the web's Trash view), with each note's `recoverableUntil`; the app counts down the days like the web.
  - **Not in this round:** notebook covers (R2 upload signing) and notebook word goals on the phone.
- **Closed 2026-12-02 (DONE).** Audited against this section; finished in the closing round:
  - The notebooks grid's **top level** now has the stats button too (it was only on notebook levels): all the account's notes, not in Trash (a private notebook's only while private notebooks show), with Notebooks instead of Sub-notebooks, no "Share of all notes", and "First note" (core `allNotesStats`).
  - The Roadmap's offline board is cached in the **account's own** SQLite file (`meta`), or `guest.db` signed out, as specified; it was always in `guest.db`.
  - Hidden notebooks: the web's "Private notebook" toggle sets the legacy `is_hidden` flag and both count as private everywhere (core `isPrivateNotebook`), so the phone's private toggle covers them; the stale comment saying the API couldn't clear the flag is fixed.
  - ~~**Still deferred** (unchanged): notebook covers, notebook word goals, bulk actions.~~ **Built 2026-12-05 (planned for 0.7, done early):** covers (colours, gradients, the website's photos, uploads through `POST /api/v1/notebooks/:id/cover`), word goals (as the web: a total for the notebook's notes, progress on cards and the open notebook), bulk actions in the Notes panel (Select: Move, Tag, Pin, Delete). PDF and print came in with (e).
- **Test on phone:** everything you can do with notebooks/tags/history on the web, done on the phone, shows up on the web and the reverse; a Draft account hits the same caps on both. Roadmap: same items, order and counts as the web's phone layout; swipe and tabs stay in step; vote on the phone and the web's count changes (and the reverse after a refresh); a guest can't vote; a suggestion shows up for the admin as under review and not on the public board.

### (e) Sharing and live collaboration (L) — DONE

- Share dialog (people with roles, link permission), shared-with-me / by-me / saved lists, recipient pin/hide/sort/tags, shared note view, collab in the WebView with presence and awareness, collab chat (text, images, audio via R2), notifications inbox.
- **Prerequisite: the yjs private-channel migration** (`yjs:` + `yjsctl:`, `can_edit_note_live`) and the presence flag on. Do not ship a second client onto public `yjs:` channels.
- Also fix `docs/tickets/shared-note-watcher-resaves-remote-edits.md` before this milestone: a watching phone re-saving every remote edit would cost battery and data as well as server writes.
- **Test on phone:** phone and web editing one shared note at once, both see each other's cursors and text without reloading; phone goes offline mid-edit, keeps typing, reconnects: merged, no conflicted copy; revoke edit access on the web: the phone goes read-only.
- **Status 2026-12-02: built** on `prelaunch/playwright-and-b7` (see `apps/mobile/README.md`, "Milestone (e)"). What's in, and how it differs from the text above:
  - **Share sheet** (a note's "…" › Share…): add a person by email as Can view / Can edit, change a role, remove someone, stop sharing, copy the link. The server runs the web's own sharing code (`POST/GET/DELETE /api/v1/notes/:id/share`, `DELETE …/share/people`, through `runAsBearer`, so `sharingOperation` acts as the bearer user): same rules and plan limits (editors need Scribe, the plan's editor cap). The link's own settings (public link, password, expiry) stay on the website.
  - **Shared** panel: notes shared with me (granted, and links I saved), each with its owner; my tags on them show and filter there only (`shared_note_tags`, as on the web). Hidden ones are left out; recipient pin/hide/sort, and a "shared by me" list, are not on the phone.
  - **Live collaboration** in the WebView: the web's Yjs room (`yjs:<noteId>`, the provider now shared in `packages/editor-web/src/yjs-provider.ts`), the web's bind sequence, carets in each person's colour (core `colorForUser`), and presence (`presence:<noteId>`, the web's payload; private when the server says so). The doc is loaded and saved through `/api/v1/collab` and kept in the account's SQLite, so a collaborative note opens and is edited offline and merges on reconnect; the owner's queued saves carry the doc (`collabState`), so the server merges rather than making a conflicted copy (it makes one only where the web would: the note has no doc any more). Local notes never connect. Peers' edits are kept on the phone and never saved from it (the web's watcher re-save, `docs/tickets/shared-note-watcher-resaves-remote-edits.md`, is avoided on the phone; the web is unchanged). Access is re-checked every 30 s while a shared note is open: edit taken away → read-only, access removed → closed.
  - **Notifications** inbox (in-app; push is v1.1, Q6): the web's wording (core `renderNotification`), unread dot on the rail; tapping opens my own note in my editor, anything else by its share link, as on the web.
  - **PDF and print** fitted (Q14 said later): the "…" menu's Export as PDF / Print, from the editor's own HTML of the note, through `expo-print` and `expo-sharing` (new native modules: a new APK).
  - **Not built:** collab chat (text, images, audio), the link-permission controls, recipient pin/hide/sort.
  - **Prerequisites:** the presence fix is done (`docs/tickets/private-realtime-presence-broadcast-read.md`; the flag goes on after the production check). **The `yjs:` private-channel migration is still not done**: the phone joins the same public `yjs:` room the web uses today. Do it before the store release (R6).
- **Closed 2026-12-03 (DONE).** Finished in the closing round:
  - **Private live-editing channels (R6, the prerequisite):** migration `20261203000001_yjs_private_channels.sql`. Joining and listening on `yjs:<noteId>` takes the presence rule (`can_see_note_presence`: the owner and the people the note is shared with; no public-link route in; a trashed note admits nobody); sending edits, carets and sync requests takes `can_edit_note_live` (the owner, a Can edit recipient, or a recipient whose link allows editing), so a view-only recipient can listen but not inject edits. One setting for both channels: `NEXT_PUBLIC_PRIVATE_REALTIME` on the web, `GET /api/v1/config` (`privateCollab`) in the app, remembered per account. The shared provider (`packages/editor-web/src/yjs-provider.ts`) joins privately after putting the user's token on the socket. A public-link-only editor (signed in, not a recipient) is no longer live: their edits still merge through the doc saves. Verified on the local stack (E2E `realtime-sync.spec.ts` (4)) and by `scripts/verify-realtime-presence.mjs` (now also checks `yjs:`).
  - **Collab chat** in the app: the web's chat (text, edit/delete your own, photo/GIF and voice attachments held until Send, quotes that jump to the text, unread badge, read-only when the owner's plan lapses), through `/api/v1/notes/:id/chat` and `/api/v1/chat/:messageId`, the web's `chatActions` run as the bearer user. Quotes use the web's Yjs relative positions (bridge 5 `captureAnchor` / `showAnchor`), so a quote taken on the phone is found on the web (E2E).
  - **Link settings** in the Share sheet: the web's "Anyone with the link" (Off / Can view / Can edit, Scribe-gated), password, expiry, hide my name, the link and view count (`PUT /api/v1/notes/:id/share/link`). Fixed on the web too: any link save without a newly typed password (changing the level, the expiry or Hide my name) removed the link's password.
  - **Pin, hide and sort** for notes shared with me: the web's With me / Saved tabs, its five sorts, pinned first, Show hidden, manual drag order (`/api/v1/shared/:shortcode/prefs`, `/api/v1/shared/order`).
  - **Roadmap E2E** specs seed and remove their own items.
  - **Still not in the app** (unchanged, not in (e)'s list): the "shared by me" list.

### (f) In-app purchase (M)

- `subscription_sources` migration, backfill, `recomputeSubscription`, Stripe webhook moved onto it (web change, ships on its own first with its tests).
- RevenueCat project, products in both stores (sandbox), offering, paywall, purchase, restore, manage, plan screen per source (§5), webhook, sync and status endpoints, the `iap` config flag.
- **Test on phone:** sandbox-buy monthly on iPhone → web shows Scribe at once. Android shows Scribe and no buy button. Cancel in sandbox, let it lapse → Draft. Comp the account manually while the store plan is active, then let the store plan lapse → still Scribe. Stripe subscriber signs into the app → "Billed through the website", no buy button. Flag off → no paywall anywhere.
- **Built 2026-12-04 (0.5.0).** Server: `subscription_sources` migration `20261204000000` with backfill; `recomputeSubscription` / `writeSource` (`src/lib/subscription-sources.ts`); the Stripe webhook and admin comps write their own source rows; `POST /api/webhooks/revenuecat` (secret check, then re-reads the subscriber from RevenueCat's REST API); `GET /api/v1/billing/status` (the paywall guard) and `POST /api/v1/billing/sync`; `iap: {ios, android}` in `/api/v1/config` (`IAP_IOS` / `IAP_ANDROID`); sandbox purchases count only with `REVENUECAT_ALLOW_SANDBOX=1`. Web: store-billed plans show "Billed through the App Store / Google Play" with no portal or checkout; account deletion warns store subscribers. App: Settings › Plan (per source, Manage, Restore), the Scribe screen (store prices, Subscribe, Restore, renewal terms), RevenueCat identity per account. Store and RevenueCat setup, in order: [`iap-setup.md`](./iap-setup.md). iOS buying is untested on a device until the EAS iOS build in (g).

### (g) TestFlight and Play internal testing (S, plus waiting)

- EAS production builds, `eas submit`, TestFlight internal group, Play internal testing track. Crash reporting (Sentry or similar) and LogRocket parity decided (Q17).
- Privacy: App Store privacy labels and Play Data safety form (account email, notes content, purchases, diagnostics; notes are **not** end-to-end encrypted, matching the web's corrected copy).
- **If the Play account is personal and new:** start the **closed test with 12+ testers for 14 days** here; Play won't allow production access without it (R3).
- **Test:** install from TestFlight and the Play Store test link on phones that never had a dev build; a few real users use it for the two weeks.

### (h) Store submission (S, plus review time)

- Screenshots (6.7"/6.9" iPhone, Android phone; iPad only if you ship iPad, Q18), descriptions, support URL, privacy policy URL, review notes with a demo account **and a reviewer OTP route** (Apple's reviewer can't receive your email codes: give them a test account with a fixed code or a password-based review login; Q19).
- In-app account deletion visible and working; restore purchases visible.
- IAP products submitted with the build if the Paid Apps Agreement is active; otherwise flag off (§5).
- **Test:** both apps approved and live; the production `iap` flag matches the agreement state.

---

## Versions (decided 2026-12-03)

The app's version follows the milestones: **minor per milestone, patch for every fix build.**

| Version | What |
|---|---|
| 0.1 | (a)–(b): sign-in, notes list, editing, local-first saves and sync |
| 0.2 | (c): offline and conflicts |
| 0.3 | (d): notebooks, tags, search, version history, roadmap |
| 0.4 | (e): sharing and live collaboration |
| 0.5 | (f): in-app purchase |
| 0.6 | (g): TestFlight and Play internal testing |
| 0.7 | tester fixes and release candidates |
| 0.8 | (h): store launch |
| 0.9 | post-launch updates |
| 1.0 | later |

- **One source of truth:** the version is `apps/mobile/package.json` `version`; `app.config.js` reads it. The build number is `apps/mobile/build-number.json` (Android `versionCode`, iOS `buildNumber`): every build takes the next one (`scripts/build-apk.mjs` does it), and it is never reused. EAS builds use the same numbers (`eas.json` `appVersionSource: "local"`): take the next one before `eas build`.
- **Settings › About** shows "Version X.Y.Z (build N)" and opens the About screen (privacy policy, terms, support, open-source licences). Seven taps on the version there open the Testing menu, which shows the commit and the server.
- **`npm run mobile:version <patch|minor>`** bumps the version, adds its heading to `apps/mobile/CHANGELOG.md` (`-- --note "…"` adds lines), commits, tags `app-vX.Y.Z` and pushes the tag. Every APK gets a new patch version: the build script refuses a second production APK of the same version and adds its own CHANGELOG line ("Android APK build N (prod) from <commit>").

---

## 8. Risks and open questions

### Risks

- **R1. Android typing in the WebView editor.** ProseMirror and Android IMEs (Gboard, Samsung) have a history of composition bugs. If the §2 prototype gate fails, the editor decision reopens, and the only alternative that keeps web collab is a large rebuild.
- **R2. Sync-core extraction.** `offline-queue.ts` (1,297 lines) mixes queue rules with IndexedDB and server actions. Extracting it touches the web's most data-sensitive code. Mitigation: the web adopts `packages/core` first, one module per PR, with the existing unit and E2E suites (offline-queue durability, sign-out offline multi-account, legacy queue owner) green at every step.
- **R3. Google Play's testing requirement.** Personal developer accounts created after Nov 2023 need a closed test with at least 12 testers opted in for 14 continuous days before production access. An organisation account (needs a D-U-N-S number) is exempt. This can add 2–3 weeks to (g)/(h).
- **R4. Store fee and GST gap.** A store Scribe subscriber nets roughly A$5.40/month against ~A$6.58 on the web. Same price, less revenue per mobile subscriber.
- **R5. App Review on web-bought Scribe.** With IAP off, Scribe unlocked by a web subscription relies on guideline 3.1.3(f), which a reviewer may not accept. With IAP on, 3.1.3(b) covers it.
- **R6. Second client on Realtime before authz is done.** The `yjs:` channels are public broadcast channels with no RLS today. A mobile client adds more traffic and more clients to a channel anyone with the room key can join.
- **R7. Guest id as a bearer secret.** (Mobile: retired by the standalone change; the app has no guest id. Still true for web guests.) Guest notes are readable by anyone with the guest UUID. A mobile app widens where that id lives (backups, device transfers).
- **R8. Background time.** iOS may kill the app before a background save finishes. Covered by the outbox, but "typed on phone, killed, not on the web until reopened" will be reported as a bug.
- **R9. Duplicate React in the monorepo** breaking Metro or Next builds.
- **R10. Realtime connection count.** Each phone adds sockets (notes, notifications, chat, presence, yjs) to the Supabase Realtime quota.
- **R11. WebView memory on old phones** with very long notes or long-running collab sessions.

### Tickets

Known problems kept out of a release, one file each in `docs/tickets/` (that folder also holds older web tickets, open and closed).

- **Flaky editor test "8: the line-break button inserts the same soft break"** (`docs/tickets/flaky-webview-line-break-button-test.md`). Closed: fixed 2026-12-12 (the caret is set directly in the test). Test only; found 2026-12-12 (0.5.7), it failed some runs on the code before 0.5.7 as well.
- **Flaky editor test "checklist off: tasks become plain lines, not bullets"** (`docs/tickets/flaky-webview-checklist-off-test.md`). Closed: fixed 2026-12-12 (the caret is set directly in the test). Test only; found 2026-12-12 (0.5.7), it failed some runs on the code before 0.5.7 as well.

### Open questions (decided 2026-11-30)

- **Q1.** Start milestones (a)–(c) before the readiness gate is fully passed? (They don't need realtime authz or the subscription work; (d), (e) and (f) do.)
  - **Decision:** Yes. Start (a)–(c) now; (d), (e) and (f) wait for their prerequisites (tier limits in the DB, yjs private channels, the subscription schema).
- **Q2.** Stay on npm workspaces, or switch the repo to pnpm if React duplication becomes a problem?
  - **Decision:** npm workspaces. pnpm is not planned; the React-duplication mitigations in §1 apply.
- **Q3.** Is the Tools section (word counter, case converter, SERP preview, OG tester, slug) part of v1 parity? Also the roadmap board, admin, the-what/the-how pages, writing sessions and AI tools?
  - **Decision:** Not in v1: Tools, Admin, The What / The How. **In v1:** writing goals and stats (word-count goals, note stats, writing sessions), and the **Roadmap** as a native screen (changed 2026-11-30, was "not in v1"): the web's phone layout (four lists, swipe + tab bar), voting for signed-in users, "Suggest a feature" through the API; milestone (d). `src/lib/text-tools/*` therefore stays out of `packages/core` for now, except the word-count helpers the stats need. AI tools are not in v1 either (they've been removed from the app).
- **Q4.** If the Android editor prototype fails the gate, how much delay is acceptable before deciding between fixing it and a different editor?
  - **Decision:** One week. If Android typing fails the §2 gate and isn't fixed within a week, the editor decision reopens.
- **Q5.** Allow switching accounts offline when the target account's access token is still valid? The web refuses all offline switches.
  - **Decision:** Yes: allow offline switching when the target account's access token is still valid; refuse (as on the web) when it would need a refresh.
- **Q6.** Push notifications (share invites, chat messages) in v1 or later? Silent push to refresh notes in the background?
  - **Decision:** Push notifications in **v1.1**, not v1. **No silent push** for background refresh.
- **Q7.** iOS guest id survives an app reinstall (Keychain) and Android's doesn't. Keep the difference or make them behave the same?
  - **Decision:** Keep the difference: the iOS guest id survives a reinstall (Keychain), Android's doesn't.
  - **Moot since 2026-12-01 (standalone):** the app has no guest id; local notes live on the device only.
- **Q8.** Is Supabase captcha protection on for OTP? If so: Turnstile in a WebView, or App Attest / Play Integrity on a server endpoint?
  - **Decision:** Check the Supabase captcha setting. If it's on, use Turnstile in a WebView on the sign-in screen. No App Attest / Play Integrity endpoint.
  - **Checked 2026-11-30:** captcha protection is **on** (`signInWithOtp` without a token returns "captcha verification process failed"). The app shows Turnstile in a WebView (`apps/mobile/src/components/turnstile.tsx`) for sending and resending the code; verifying the code needs no token. The signup and magic-link hook emails both use `loginCodeEmail`, so the 6-digit code is always in the email.
- **Q9.** Harden guest endpoints with a per-device secret before mobile ships (also a web change)?
  - **Decision:** Yes: add a per-device guest secret to the guest endpoints **before mobile ships** (web change too; plan it into milestone (b)'s backend work).
  - **Status 2026-12-01:** the API half was built, then removed on 2026-12-01 with `/api/v1/guest/*` (guest notes are phone-only). This no longer blocks mobile; the web half stays open for the web's own guests.
- **Q10.** Store prices outside Australia: let the stores convert from AUD, or set USD/other prices by hand?
  - **Decision:** Let the stores convert from AUD.
- **Q11.** Free trial or intro offer on the store subscriptions?
  - **Decision:** No free trial or intro offer.
- **Q12.** RevenueCat restore behaviour: keep a store subscription with the original JustNoted account (recommended), or transfer it to whichever account restores?
  - **Decision:** Keep with the original JustNoted account (RevenueCat "keep with original app user").
- **Q13.** Check, at submission time, the US and Australian rules on linking to the website for purchase. Any interest in US-only web links later?
  - **Decision:** No web prices or links in the app on any storefront. No US-only linking.
- **Q14.** PDF and manuscript export on mobile: generate in the WebView, on the server, or leave for later?
  - **Decision:** Later. No PDF/manuscript export on mobile in v1 (sharing a note as text/markdown stays in v1).
  - **Changed 2026-12-02:** PDF and print of a single note fitted into (e) (the editor's HTML, printed by the OS). Manuscript export is still later.
- **Q15.** Encrypt the local SQLite files (SQLCipher) in addition to the OS's file protection?
  - **Decision:** No SQLCipher. The OS's file protection only.
- **Q16.** Google Play account: personal (12-tester / 14-day closed test) or organisation (needs D-U-N-S)?
  - **Decision:** Organisation account (needs a D-U-N-S number). The 12-tester / 14-day closed test doesn't apply, so R3 is mostly retired; the D-U-N-S lookup can take a couple of weeks, so start it early.
- **Q17.** Crash reporting and session replay on mobile: Sentry, LogRocket's RN SDK, or both? (Privacy labels change with each.)
  - **Decision:** Sentry. No LogRocket on mobile.
- **Q18.** iPad and Android tablets: supported in v1 (needs tablet layouts and screenshots) or phone-only?
  - **Decision:** Phone-only in v1 (no iPad or Android tablet layouts or screenshots).
- **Q19.** How should App Review sign in: a review account with a fixed OTP, or a hidden password login for that account only?
  - **Decision:** A fixed code for **one review email only**. Supabase's test-OTP setting is for phone numbers, not email (verify), so this likely needs a small server path that accepts the fixed code only for that one address (and is rate-limited and logged); every other email keeps normal OTP.
- **Q20.** The Paid Apps Agreement: if Apple requires a GST-registered ABN, will you register for GST (which would also mean charging GST on web sales), or launch with in-app purchase off on iOS until then?
  - **Decision:** Include in-app purchase at launch. If Apple needs a GST-registered ABN, you'll register. The §5 server flag stays as a safety switch, but the plan is IAP on in v1 on both stores.
- **Q21.** Who owns the plan when two sources are both active, for display and "Manage" purposes: manual first (as proposed), or the paid source?
  - **Decision:** Show the **paid** source (App Store / Play / Stripe) on the plan screen and for "Manage"; **manual keeps the entitlement** (stays the owner in `recomputeSubscription`, so removing the paid source never drops the user while the comp is live).
