# JustNoted mobile (Expo)

Milestones (a) to (e) of `docs/mobile/PLAN.md`. **The app is standalone and offline-first** (PLAN.md "Standalone", 2026-12-01, the final design): it works on the phone alone, with no PC, network or server. Every note is saved on the phone the moment it changes. Without an account, notes stay on the device only ("Notes without an account are saved only on this phone. Sign in to sync and back them up."). Signing in (email code) is optional, offers to move local notes into the account, and only adds sync: account notes are read from Supabase and written through `/api/v1`; with no network, or a server without `/api/v1` yet, everything keeps working and the account's changes wait queued. The web's Milkdown editor runs in a WebView with a native formatting bar; navigation is a two-stage drawer (side panel, then the rail).

- Expo SDK 58, React Native 0.88, React 19.3, Expo Router (`src/app/`)
- Bundle ID / package: `com.madstonedev.justnoted`
- Shared code: `@justnoted/core` (types, list and sync rules), `@justnoted/editor-web` (the editor, its bridge and the WebView bundle), `@justnoted/api-client` (typed `/api/v1` client)

## Layout

```
src/app/_layout.tsx        root: gesture, keyboard, auth and notes providers; screens
src/app/index.tsx          the open note in the editor, with the drawer over it
src/app/sign-in.tsx        email → 6-digit code (Turnstile captcha, as on the web); a modal
src/app/settings.tsx       account, sign out, Trash, where local notes live, sync status
src/app/trash.tsx          restore or delete for good (accounts)
src/editor/                the WebView editor (note-editor.tsx), formatting bar, the
                           open-never-edits session (decideEditorChange), the generated
                           editor HTML (editor-html.generated.ts, gitignored)
src/navigation/            two-stage drawer (drawer.tsx, rules in drawer-math.ts), rail, panels
src/sync/space-store.ts    one SQLite file per space: notes, outbox, pending deletes (tested on node:sqlite)
src/sync/engine.ts         outbox → /api/v1 with the web's conflict rules; reconcile (tested)
src/sync/notes-provider.tsx  local (device-only) + account engines; Realtime, 12 s poll, AppState, NetInfo for the account
src/lib/                   supabase client + encrypted session storage, env, account list read
src/theme/                 redesign tokens (keep in step with src/app/globals.css)
```

Where the data lives: `guest.db` (local notes: on this device only, never sent anywhere; the file name is kept from before the standalone change) and `acct-<user id>.db` (one per account) in the app's SQLite directory; the session (encrypted) in SQLite with its key in the Keychain/Keystore. Signing out leaves the account's file on the phone, unopened, until that account signs in again.

## Commands (from the repo root)

```sh
npm install                      # installs every workspace
npm run mobile:go                # expo start --go (dev server for Expo Go)
npm run mobile                   # expo start (dev server for a dev build)
npm run mobile:android           # expo run:android (local Android dev build, see below)
npm run mobile:local-stack       # Metro for the dev build, pointed at the LOCAL stack (see "Testing milestone (b)")
npm run dev:local-stack          # the web on :3050 against the local stack (serves /api/v1)
npm run build:editor             # rebuild the WebView editor bundle (the start scripts do it first)
npm run test:editor-webview      # the editor bundle in Chromium: bridge, open-never-edits, flush, commands
npm run test:mobile              # vitest: pure modules in src/lib
npm run test:core                # vitest: packages/core
npm run typecheck -w @justnoted/mobile
npm run doctor -w @justnoted/mobile
```

`expo-doctor` reports one known issue: two copies of `react` (the web's 19.0.9 at the root, this app's 19.3.0 here). `metro.config.js` pins every `react` import to this app's copy, so the bundle contains one React. Check with `npx expo export --source-maps` if in doubt.

## Environment variables

All four are public values (the website already ships them to every browser). None is a secret; never put a service-role key or other secret in an `EXPO_PUBLIC_` variable, because it is compiled into the app.

| Variable | Value |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | same as the web's `NEXT_PUBLIC_SUPABASE_URL` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | same as the web's `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| `EXPO_PUBLIC_TURNSTILE_SITE_KEY` | same as the web's `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (Supabase captcha is on; sign-in fails without it) |
| `EXPO_PUBLIC_TURNSTILE_BASE_URL` | optional, default `https://justnoted.app`; must be a hostname the site key allows |
| `EXPO_PUBLIC_API_URL` | optional, default `https://justnoted.app`: where `/api/v1` lives. `npm run mobile:local-stack` sets `http://localhost:3050` |

- **Local dev server:** `apps/mobile/.env.local` (gitignored; copy `.env.example`).
- **EAS builds:** the build servers don't see `.env.local`. Either push the file once: `npx eas-cli@latest env:push --environment development --path .env.local` (repeat for `preview` and `production` when you need them), or set each one: `npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_URL --environment development --visibility plaintext`, which asks for the value (add `--value` only if you're happy for it to land in shell history). The `development` build profile reads the `development` environment. Check with `npx eas-cli@latest env:list --environment development`.

## Run in Expo Go (milestone a; no build, no Apple account)

Everything milestone (a) uses ships inside Expo Go for SDK 58 (expo-router, expo-secure-store, expo-sqlite, expo-crypto, react-native-webview, safe-area-context, screens; `@noble/ciphers` and supabase-js are plain JS). Checked against `apps/expo-go/package.json` at the `sdk-58` tag, and the dev server serves an `exposdk:58.0.0` manifest with both bundles compiling.

1. **Install Expo Go** from the App Store / Play Store. It must support SDK 58 (Settings tab in Expo Go shows the supported SDK; at the time of writing the store builds are 58.0.x).
2. **Env vars:** copy `apps/mobile/.env.example` to `apps/mobile/.env.local` and fill it from the web's `.env.local` (table above). The dev server reads it; nothing goes to EAS.
3. **Start the dev server** from the repo root: `npm run mobile:go`. The `--go` flag matters: because `expo-dev-client` is installed, plain `expo start` serves the dev-build QR code instead.
4. **Open it on the phone** (phone and PC on the same Wi-Fi):
   - iPhone: scan the QR code with the Camera app.
   - Android: scan it from inside Expo Go.
5. **If the phone can't connect** (spinner, then a timeout): WSL is in mirrored networking mode, so the phone talks to Windows on port 8081 and the Hyper-V firewall blocks that by default. Either allow it once (admin PowerShell):
   ```powershell
   New-NetFirewallHyperVRule -Name Metro8081 -DisplayName "Metro 8081" -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol TCP -LocalPorts 8081
   ```
   or use a tunnel: `npm run mobile:go -- --tunnel` (Expo offers to install `@expo/ngrok` the first time; slower, but works from any network).
6. **Test (milestone a):** sign in with a code, compare the list order with the web, close Expo Go fully and reopen the project (still signed in), sign out.

What's different from a dev build:
- The app runs inside Expo Go: Expo Go's name, icon and bundle ID, not `com.madstonedev.justnoted`. `app.json` plugins and native config are ignored.
- SecureStore keys live in Expo Go's keychain, so the session survives only as long as Expo Go stays installed. Fine for development.
- **Expo Go only runs the newest SDK.** When SDK 59 reaches the stores (a 59 canary already exists), the iOS Expo Go stops opening this project until it is upgraded (`npx expo install expo@^59 --fix` in `apps/mobile`, then re-check). On Android you can install an older Expo Go from expo.dev/go; on iOS you can't.

## Local Android builds in WSL (no EAS cloud)

Needed once a milestone adds a native module Expo Go lacks (see the table below), or to test the real `com.madstonedev.justnoted` package. Two ways, both on this machine:

- **`npm run mobile:android`** (`expo run:android`): no Expo account needed. Generates `apps/mobile/android/` (gitignored; regenerated from `app.json`, never edit it by hand), builds a debug APK with Gradle, installs it on the connected phone, sets up `adb reverse` so the phone reaches Metro through adb (no Wi-Fi/firewall issue), and starts the dev server. Signed with the debug key.
- **`npx eas-cli@latest build --local -p android --profile development`**: same recipe as the EAS cloud build, run on your PC (no cloud build minutes). Needs `eas login`; signs with the EAS-managed keystore and writes `build-<timestamp>.apk` in `apps/mobile` (gitignored). Use this for `preview`/`production` builds you want to share or upload to Play.

The two are signed with different keys, so one can't update the other: `adb uninstall com.madstonedev.justnoted` first (that also clears the stored session).

Env vars: a development build loads its JavaScript from the dev server, which reads `.env.local`, so the APK holds no env values. `preview`/`production` builds embed the JavaScript: set the vars in EAS (`env:push`, above), which `eas build --local` reads for the profile's `environment`.

### One-off setup (Ubuntu 24.04 in WSL)

Already done on this machine (checked: JDK 17, SDK in `~/android-sdk` with the packages below, variables in `~/.bashrc`). On a fresh machine:

```sh
# 1. JDK 17 (React Native 0.88 / AGP 9 builds with 17)
sudo apt update && sudo apt install -y openjdk-17-jdk unzip

# 2. Android command-line tools (no Android Studio needed). Get the current
#    "Command line tools only" Linux zip link from developer.android.com/studio
mkdir -p ~/android-sdk/cmdline-tools && cd ~/android-sdk/cmdline-tools
curl -Lo tools.zip "<link to commandlinetools-linux-…_latest.zip>"
unzip tools.zip && mv cmdline-tools latest && rm tools.zip

# 3. Environment (add to ~/.bashrc, then open a new shell)
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
export ANDROID_HOME=$HOME/android-sdk
export PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH

# 4. SDK packages React Native 0.88 asks for (compileSdk 37, build-tools 37.0.0, NDK 27.1)
sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.22.1"
```

Keep the repo on the Linux filesystem (`~/…`, as now), not under `/mnt/c`; Gradle is many times slower across the boundary. The first build downloads Gradle and dependencies; a clean debug build took about 6 minutes on this machine (checked with `expo prebuild -p android` + `./gradlew assembleDebug`). Later builds are incremental.

### Connecting the phone to WSL

- **Wireless debugging (Android 11+, simplest):** on the phone, Settings › About › tap Build number 7 times; then Developer options › Wireless debugging › on › *Pair device with pairing code*. In WSL: `adb pair <ip>:<pairing port>` (enter the code), then `adb connect <ip>:<port shown on the Wireless debugging screen>`, and `adb devices` should list it. Phone and PC on the same Wi-Fi.
- **USB:** WSL can't see USB devices by itself. Install usbipd-win in Windows (`winget install usbipd`), then in admin PowerShell `usbipd list`, `usbipd bind --busid <id>`, `usbipd attach --wsl --busid <id>`; enable USB debugging on the phone and accept the prompt.
- **No adb at all:** `explorer.exe .` from `apps/mobile` opens the folder in Windows; copy the APK to the phone and install it (allow installs from that app). Then start Metro with `npm run mobile` and connect over Wi-Fi as in the Expo Go section.

## Testing milestone (b) on Android over USB (WSL)

### What changed natively (rebuild once)

Milestone (b) added native modules, so the dev build you installed for (a) can't run it: **react-native-gesture-handler, react-native-reanimated + react-native-worklets, react-native-keyboard-controller, @react-native-community/netinfo, expo-haptics, react-native-svg.** No new config plugins or permissions. After this one rebuild, JavaScript changes (including the editor bundle) need no rebuild: Metro serves them.

### Which server the app talks to

`/api/v1` (saves, guest notes) exists only on this branch, so production can't serve it yet. Test against the **local stack** (recommended): local Supabase + local Valkey from `.env.e2e`, the web from this branch on :3050, nothing touches production. You sign up fresh there (codes arrive in Mailpit), so you won't see your real notes.

(Alternative, not recommended: keep `apps/mobile/.env.local` on production Supabase and run `npm run dev` with `EXPO_PUBLIC_API_URL=http://localhost:3050`. That runs this branch's unmerged server code against production data and production Valkey.)

### Step by step

1. **Connect the phone (USB)**. Once: in Windows, `winget install usbipd`. On the phone, Developer options › **USB debugging** on. Plug it in. In an **admin PowerShell**:
   ```powershell
   usbipd list                          # find the phone's BUSID (e.g. 2-3)
   usbipd bind --busid 2-3              # once per phone
   usbipd attach --wsl --busid 2-3      # after every replug / reboot
   ```
   In WSL: `adb devices`. Accept the "Allow USB debugging" prompt on the phone; it should then say `device`.
2. **Start the local stack** (repo root, WSL):
   ```sh
   npx supabase start                                  # if not running
   npx supabase stop && npx supabase start             # once: loads the new sign-in code email template
   docker compose -f e2e/docker-compose.yml up -d      # Valkey on :6380, if not running
   ```
3. **Install packages and rebuild the dev build** (repo root):
   ```sh
   npm install
   adb uninstall com.madstonedev.justnoted       # only if the installed build came from `eas build --local` (different signing key)
   cd apps/mobile && npx expo prebuild -p android --clean && cd ../..
   npm run mobile:android            # builds the editor bundle, the APK (a few minutes), installs it
   ```
   When it has installed and opened, stop it (Ctrl+C): it started Metro with your production `.env.local`.
4. **Terminal 1: the web on the local stack** (repo root): `npm run dev:local-stack`. Wait for `Ready`. On the PC, open http://localhost:3050 for the web side of the tests.
5. **Terminal 2: Metro for the phone** (repo root): `npm run mobile:local-stack`. It:
   - points the app at the local stack **whatever `apps/mobile/.env.local` says**: Supabase `http://localhost:54321`, API `http://localhost:3050`, and Cloudflare's always-pass Turnstile **test** key. It runs Expo with `EXPO_NO_DOTENV=1`, which stops the CLI loading `.env` files *and* makes `metro.config.js` hide `apps/mobile/.env*` from Metro (in development Expo otherwise bundles those files and merges them over the values Metro was started with, which is how `.env.local`'s production Supabase URL kept winning), passes every `EXPO_PUBLIC_*` value itself, and starts Metro with `--clear`;
   - runs `adb reverse` for 8081 (Metro), 3050 (API) and 54321 (Supabase), so the phone reaches them as `localhost` over USB, and **keeps them**: a USB reset (re-attach, cable, the phone switching USB mode) wipes every rule, Expo only puts back 8081, so the script checks every 5 s and restores the others (`[local-stack] adb reverse tcp:54321 was gone (USB reset?); restored`). Without it the app logs `[auth] … FAILED … Failed to connect to localhost/127.0.0.1:54321`; by hand: `adb reverse tcp:54321 tcp:54321` and `adb reverse tcp:3050 tcp:3050`;
   - once Metro answers, opens the dev build on the phone with the dev-client deep link (`adb shell am start -a android.intent.action.VIEW -d "exp+justnoted://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" com.madstonedev.justnoted`). Set `MOBILE_NO_OPEN=1` to skip that.

   **Check the badge:** in a dev build, next to the menu button (and on the sign-in screen) the app shows **LOCAL** (amber) or **PROD** (red), decided by the Supabase host the app really uses. **PROD?!** means the build was started for the local stack but a `.env` file still overrode it (restart Metro with this script; changes to `metro.config.js` need a restart). Tap the badge for the Supabase and API URLs.

   **Check Metro's log:** at launch the app prints `[env] backend=LOCAL supabase=http://localhost:54321 api=http://localhost:3050` and `[auth] GET http://localhost:54321/auth/v1/health → 200 (… ms, via kong/2.8.1)`. Dev builds log every Auth request the same way, e.g. `[auth] POST http://localhost:54321/auth/v1/otp → 200 (… ms, via kong/2.8.1) captcha=sent` when you ask for a code. (Bodies, tokens and email addresses are never logged.) Local-stack data on the phone is kept apart from production data (its own `local-*.db` files and session), so switching between the two never mixes them.
6. **Sign-in codes**: open Mailpit at http://127.0.0.1:54324 on the PC; each code email is there.
7. Run the **tests below**, then the editor gate: [`docs/mobile/editor-gate-android.md`](../../docs/mobile/editor-gate-android.md).

### No USB in WSL? Install and connect with Windows adb.exe, or copy the APK

If `usbipd` isn't set up, WSL's `adb` can't see the phone. Windows can:

- **Windows adb.exe:** install Android's platform-tools for Windows (`winget install Google.PlatformTools`), plug the phone in, then in PowerShell:
  ```powershell
  adb.exe devices
  adb.exe install -r \\wsl.localhost\Ubuntu\home\<you>\development-sandbox\justnoted\apps\mobile\android\app\build\outputs\apk\debug\app-debug.apk
  adb.exe reverse tcp:8081 tcp:8081; adb.exe reverse tcp:3050 tcp:3050; adb.exe reverse tcp:54321 tcp:54321
  adb.exe shell am start -a android.intent.action.VIEW -d "exp+justnoted://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" com.madstonedev.justnoted
  ```
  Build the APK in WSL first with `cd apps/mobile/android && ./gradlew assembleDebug`. WSL is in mirrored networking mode, so Windows' `localhost:8081/3050/54321` reach the servers running in WSL and `adb.exe reverse` carries them to the phone. Start Metro with `MOBILE_NO_OPEN=1 npm run mobile:local-stack` (its own `adb reverse` / deep-link steps would only warn). Use one adb at a time: a Windows adb server and a WSL adb server fight over port 5037 (`adb kill-server` on the side you're not using).
- **File copy, no adb at all:** `explorer.exe apps/mobile/android/app/build/outputs/apk/debug` opens the folder in Windows; copy `app-debug.apk` to the phone (USB file transfer, or a cloud drive), tap it and allow installs from that app. Without adb there's no `adb reverse`, so the phone must reach the PC over Wi-Fi instead of `localhost`; that needs the LAN IP in place of `localhost` and the firewall rule from the Expo Go section, so prefer one of the adb routes for the local stack.

### Tests for (b) (PLAN.md §7)

| Test | Expect |
|---|---|
| First launch, no account, **airplane mode** | The app opens and you can write straight away: no sign-in, no network needed. New note from the drawer or rail; edit, pin, rename, delete all work offline |
| Drawer: swipe right from the left edge | Side panel (Notes), screen width minus a rail-wide strip of the note still visible on the right. Swipe right again: the rail slides in on the left, the panel shifts right, together they fill the screen |
| Rail | Icons only, Notes/Notebooks/Shared at the top; New note, Notifications, Roadmap, Settings and the account at the bottom. Long-press an icon: its name appears beside it. Tapping Notes/Notebooks/Shared switches the panel and keeps the rail open |
| Trash | A button fixed at the bottom of the side panel (signed in) |
| Formatting bar | With the keyboard down (editor focused), the bar clears the gesture bar / 3-button bar; with the keyboard up it sits directly on the keyboard, no gap |
| Drawer: slow swipe left from rail | Rail closes, panel stays. Slow swipe left again: panel closes |
| Drawer: fling left from rail | Both close at once |
| Drawer: tap the dimmed note / Android back | Closes (back: one stage at a time) |
| Settings › Accessibility › Remove animations (Android) | Drawer jumps between stages, no slide |
| Pinned notes | Always at the top of Notes, in the same order as the web |
| Local notes | First launch shows "Notes without an account are saved only on this phone. Sign in to sync and back them up." once; the same line sits at the top of the notes list and in Settings. Nothing is sent anywhere |
| Sign in with local notes on the phone | Offered once: "Move your notes into your account?" Move: they become account notes at once (same text), the line at the top of the list goes; they reach the web once synced. Also: a local note's … menu › Move to my account, and Settings |
| Signed in, flight mode | Create, edit, rename, pin, delete all work; the cloud icon shows they're waiting. Flight mode off: they sync |
| Sign in (rail › avatar › Sign in, code from Mailpit) | Loading state, then the account's notes, alongside any local notes you kept |
| Edit on the phone | On the web (signed in, same account) within a few seconds |
| Edit on the web | On the phone within ~12 s (instantly when Realtime is connected), when you're not typing in that note |
| Open a note on the phone without typing | The web shows no new edit ("just now") for it |
| Type, then immediately press Home | Text on the web within seconds |
| Type, then swipe the app away within a second | Reopen: text is there; reaches the web after reopening |
| Rename (title field), pin (pin icon), delete (… › Move to Trash) | Same on the web. Trash (Settings or the bottom of Notes): restore brings it back; Delete for good removes it |
| Same note: edit on the web, then (phone offline) on the phone, phone back online | Nothing lost: one of the two texts is in a "(conflicted copy)" note (offline conflicts are milestone c's focus; tell me if you see anything else) |

## Milestone (c): offline and conflicts

- **Outbox rules are shared with the web** (`packages/core/src/outbox-rules.ts`): collapse (a delete wins; a queued create takes the text and title; a newer edit replaces a queued one from the same base, in place), per-note order, backoff (5 s doubling to 5 min) and "Sync problem" after 3 failed attempts. The web's `src/utils/offline-queue.ts` and the app's `src/sync/space-store.ts` both call them.
- **Conflicts never overwrite.** A queued edit replayed against a note the web changed: the web's text stays in the note and the phone's becomes one "(conflicted copy, <time>)" note (copy id fixed when the edit was queued, so retries make one). If the note is open in the editor, the phone's text stays and the web's becomes the copy. A note trashed or purged on the web while edited here becomes "(recovered)". Decided on the phone in one SQLite transaction (`src/sync/engine.ts`).
- **Sync state:** per note (cloud icon = waiting, warning = Sync problem) and overall (a dot on the account avatar in the rail; Settings → Sync and the Accounts screen, with **Retry now**). Offline is "waiting", never "Sync problem": nothing is sent or counted while NetInfo says there's no connection.
- **Accounts (up to 5)** (`src/lib/accounts.ts`, `src/lib/supabase.ts`): each account has its own Supabase client and stored session, its own `acct-<id>.db` (notes, outbox, last open note). Switching flushes the editor and sends what it can first; offline it's allowed while the target's access token is still valid. A queued write is only ever sent with its own account's token. Sessions from older builds are moved over on first launch.
- **Safe sign-out** (`src/sync/session-flow.ts`): flush, send the outbox, then sign out. Unsynced changes or no connection: a warning and a second **Sign out anyway**. A signed-out account's file stays on the phone (Accounts → Signed-out accounts) until it signs in again, or the user discards it.
- **Finished 2026-12-01 (item 10):** accounts are reached from the avatar's account sheet (switch, Add account, signed-out accounts with their waiting count, Manage accounts). Adding an account now flushes and syncs the current one first, as switching does, and shows "Switching to …" until the new account's notes are there (`src/sync/account-place.ts`). Each account reopens only its own last note (a new one opens its own first note, never the phone's last local note); the notebook filter resets per account. Signing back in to a signed-out account starts with its email filled in.
- **Editor WebView killed by the OS:** remounted and the note reloaded from SQLite (`src/editor/recovery.ts`). To try it: Settings → tap **Version** 7 times (dev builds: always shown) → Testing → **Crash the editor** (Android loads `chrome://crash`, which really kills the renderer; iOS simulates it).
- **Native changes:** none. A dev build picks this up from Metro; a standalone APK (`mobile:apk:*`) embeds the JavaScript, so it needs rebuilding.

## Editor round 4 and milestone (d)

- **Editor (shared with the web, `packages/editor-web`):** the checklist button turns tasks off into plain lines (`tasksToPlainText`); indent/outdent are greyed out when they can't act (`canIndent`/`canOutdent` in the active state); the link popover (caret in a link: shortened URL that opens in the browser, Edit URL and text, Copy, Unlink; drawn natively above the link's line, `src/editor/link-popover.tsx`; on the web `src/components/editor/link-popover.tsx`); "Caps Lock looks to be on" after Shift+Enter (`caps-hint.ts`, the pill fades after 3.5 s); Gboard's clipboard strip inserts converted like a paste (`keyboardMarkdownInsert` in `plugins.ts`). Bridge version 3.
- **Reopen where I left off:** each note's scroll and caret are kept in its space's SQLite `meta` (`view:<id>`) and restored on open without the keyboard. If the last note was deleted the screen says "Select a note from the ☰ notes panel, or + create a new one."
- **Leaving the app:** the editor hands over its last keystrokes itself when the page is hidden (Android pauses the WebView soon after); for 30 s after going to the background (5 s after coming back) every change is sent at once, not after the typing debounce. iOS asks for background time while it sends (`modules/background-time`, a local Expo module; absent in Expo Go, where it simply runs in the time left). Coming back pushes and pulls at once.
- **Sync status:** the note header's icon (account notes only) and its bottom sheet (`src/sync/sync-status.ts`, the web's wording): grey cloud for saving / waiting / offline, amber only for failures while online ("Sync problem", or a change the server refused), the accent cloud for Synced. "Sync now" when online. No connection never counts as a failed attempt (`engine.ts` `unreachable`).
- **Milestone (d):** notebooks (create, rename, colour, private, nest, delete, through `/api/v1/notebooks` with the web's Draft cap), moving notes (queued, offline), the notebooks grid with stats, tags, Trash with retention countdown, version history (`src/app/history.tsx`; restore through the editor, `src/editor/restore-bus.ts`), the note's "…" menu (`src/components/note-menu.tsx`), and the native Roadmap (`src/app/roadmap.tsx`). See PLAN.md (d) "Status".
- **Sort and filters (same as the web, `packages/core/src/list-options.ts`):** the filter button beside the search opens a sheet with Sort (Manual, the default; Last edited; Created; Title A–Z; Notebook), Source (All / Local / Cloud), Pinned (All / Pinned / Unpinned) and Tags (my tags only, most used first, search over 8, only the notebook's tags inside a notebook). Sort and tags are remembered per account (the web's `justnoted_sort:<id>` / `justnoted_tags:<id>` keys); source and pinned last for the session. In Manual sort, hold a note and drag to reorder (`src/components/drag-reorder.tsx`; core `reorderManual` over the whole manual list, queued order writes); a hold without moving opens its menu.
- **Notes list status dots** (the web's meanings): green saved to cloud, grey on this device only, amber not synced yet (also offline and "Sync problem"), red a conflicted copy. Tap a dot for "Storage & status" (`src/components/note-status-dot.tsx`).
- **No system dialogs:** every message and confirm is a JustNoted dialog (`src/components/dialog.tsx`, `showAlert` / `confirm`, same call shape as `Alert.alert`) or a bottom sheet. The avatar opens the account sheet (`src/components/account-sheet.tsx`); Settings is grouped like the web's (Account, Plan & usage, Sync & data, Appearance, About).
- **Haptics** all go through `src/lib/haptics.ts`. Android drives the vibrator directly through the app's own module (`modules/jn-haptics`): Android's predefined click / tick / double-click effects, marked as touch feedback (Android 13+), or a 20 ms full-strength pulse on Android 9 and older. Neither expo-haptics Android path was reliable: `performAndroidHapticsAsync` (View.performHapticFeedback) was silently dropped on a Samsung with touch vibration on, and `impactAsync` is a 50 ms vibration at amplitude 30/255. Without the module (Expo Go) the system haptic is the fallback. Settings → Testing → **Haptics** plays a tap, a tick and the warning and shows how they played.
- **Native changes:** `expo-clipboard` (copy link, copy Markdown), the local `background-time` module (iOS only) and the local `jn-haptics` module (Android only). Android needs a new APK for `expo-clipboard`.

## Speak a note

- **On the phone only** (`src/speak/recogniser.ts`, `expo-speech-recognition`): iOS 26+ with Apple's SpeechTranscriber (below), otherwise iOS with `requiresOnDeviceRecognition`; Android only where the system's on-device recogniser exists (13+), because the library would otherwise fall back to one that may use the internet. No audio file, no network; `speak-privacy.test.ts` holds the code to it. The library is pinned exactly: 58.0.2 wrote transcripts to Android's log.
- **Which engine** (`speech-engine.ts`, pure and tested). iOS 26+ with `SpeechTranscriber.isAvailable`, the language supported and its model installed: SpeechAnalyzer + SpeechTranscriber (`modules/jn-speech`, our own Expo module). Everything else on iOS (16.4 to 18, an iPhone without it, a language it lacks, the model not here yet, or the transcriber failing part-way): `SFSpeechRecognizer`, on-device only. A missing model is asked for when the sheet opens, waited on for 3 s, then left to download while the older engine listens. Language: the phone's, else English (Australia); the sheet names it when it isn't the phone's own. Settings › About › Testing shows the engine in use.
- **Each sentence once** (`hearWords`, `hearTimed`). Recognisers send a finished stretch again (a second final on Stop or after a restart, often re-punctuated; the same words as a guess; a "whole" version with it still in front): that replaces the first. SpeechTranscriber says which audio each result is for, so there it's exact.
- **The library is patched** (`patches/expo-speech-recognition+58.2.0.patch`, applied by this package's `postinstall` with patch-package; the web server doesn't install this workspace, so it isn't involved). Android only: creating a recogniser for a language check or a model download can't crash the app when the service has gone, and those recognisers and their threads are always released. Upgrading the library: check whether it does this itself, then drop the patch or make it again (`npx patch-package expo-speech-recognition --patch-dir apps/mobile/patches --include 'ExpoSpeechRecognitionModule\.kt$'`, from the repo root). An install fails if the patch doesn't apply.
- **What the sheet promises**: "Audio stays on this phone", and where the words go (`wordsGoTo`). In a shared note it listens only after Start.
- **Rules and session** (`speak-rules.ts`, `speak-session.ts`, pure and tested): the 5-minute limit, restarting a recogniser that stops by itself, pausing (which turns the microphone off), and never losing words. `speak-run.ts` (pure, tested) is everything around a session: permissions, downloads, the server switch, and never starting with the app in the background. `audio-lease.ts`: who has the microphone's audio session, so a late clean-up can't cut off a newer recording. `speak-sheet.tsx` draws it.
- **Into a note**: `insertText` over the bridge (bridge 9; `packages/editor-web/src/insert-text.ts`), one undo step of its own. If the words can't go in (the note closed or became read-only), they're saved as a new note in the same storage (a phone-only note's words stay on the phone) and the person is told. An unanswered request isn't a refused one: `src/editor/spoken-insert.ts` settles it with the editor (`cancelInsert`) first, so the words never end up in both.
- **Undo on a live note** now goes through the shared doc's undo manager (the toolbar's Undo did nothing after a peer's edit before), and takes back only this person's edits.
- **Switch**: `SPEAK_NOTE=1` on the server (`speakNote` in `GET /api/v1/config`; read at run time, so a restart is enough). Works signed out; remembered on the phone for offline. Always on in dev and local-stack builds.
- **Microphones:** one in the rail beside New note; one in the formatting bar, which shows while the text or the title is being edited (`speak-placement.test.ts`).
- **Native change:** `expo-speech-recognition`, `expo-localization`, `modules/jn-speech` (iOS): a new build is needed. Checks for a real phone: `docs/mobile/PLAN.md` §6.

## Milestone (e): sharing and live collaboration

- **Share sheet** (`src/components/share-sheet.tsx`; a note's "…" › Share…): add a person by email as Can view / Can edit, change a role, remove, stop sharing, copy the link. **Link settings** (`share-link-settings.tsx`, rules in `src/collab/link-rules.ts`): the web's "Anyone with the link" (Off / Can view / Can edit, Scribe-gated; Published shown as "soon"), the link with Copy, and while it's on: Password (blank keeps the current one), Expires (a date) and Hide my name (off for a Can edit link). Each change saves at once (`PUT /api/v1/notes/:id/share/link`); the view count shows under the title. The server runs the web's `sharingOperation` as the bearer user (`/api/v1/notes/:id/share`), so the web's rules and plan limits apply and its wording is used ("Collaboration is a Scribe feature…", "You've reached your collaborator limit (n)…"). Needs a connection and says so.
- **Shared panel** (`src/components/shared-panel.tsx`, data in `src/collab/shared-notes.tsx`, rules in `shared-rules.ts`): the web's tabs, With me and Saved, each note with its owner, cached in the account's SQLite for offline. My tags on shared notes (`shared_note_tags`) show and filter there only, and are set from the shared note's "…" › My tags. **Pin, hide and sort**, my view only, as on the web: the web's sorts (Manual, Last edited (default), Last added, Title A–Z, By owner; remembered on the phone), pinned first in every sort; long-press a note for Pin / Hide (Hide on With me only; "Show hidden (n)" shows them faded); in Manual, hold and drag to reorder (`PATCH /api/v1/shared/:shortcode/prefs`, `PUT /api/v1/shared/order`).
- **A shared note** opens in the same editor (`EditorAdapter` in `src/editor/note-editor.tsx`): read-only for viewers; an editor's changes are saved as the web's are (`PATCH /api/v1/shared/:shortcode`). Re-checked every 30 s and on coming back: edit taken away → read-only; access removed → closed with a message.
- **Live collaboration** (`packages/editor-web/src/webview/collab.ts`, `src/collab/`): the web's Yjs room over Supabase Realtime, with carets (each person's colour, `colorForUser` in core) and presence avatars in the header (`presence:<noteId>`, the web's channel; tap for who's there). The doc is loaded and saved through `/api/v1/collab` and kept in the account's SQLite (`collab-store.ts`): a collaborative note opens and can be edited offline (once it has been opened online), and its doc merges on reconnect; queued saves of my own collaborative notes carry the doc, so the server merges instead of making a conflicted copy. Peers' edits are kept on the phone and never re-saved from it. Local notes never connect. The note's sub-header says Connecting… / Live / Offline.
- **Private live channels**: when the server's `NEXT_PUBLIC_PRIVATE_REALTIME` is on (`GET /api/v1/config`, remembered per account in SQLite, `src/collab/realtime-config.ts`), the app joins `presence:<noteId>` and `yjs:<noteId>` as private channels, exactly as the web does, so only the owner and the people the note is shared with get in (migration `20261203000001_yjs_private_channels.sql`; sending edits needs edit access).
- **Collab chat** (`src/components/chat-sheet.tsx`, `src/collab/chat.ts`, rules in `chat-rules.ts`): the chat button in the editor's header (with an unread badge) shows for a note shared with me, or my note once it's shared. The web's chat: text, edit and delete your own (long-press), "Message deleted" / "(edited)", one attachment per message held until Send with an optional caption: a photo (re-encoded to JPEG, max 1600 px; GIFs as they are) or a voice message (record, play back, delete or send); quotes: select text in a live note, tap Quote, and tapping a message's quote jumps to it (bridge `captureAnchor` / `showAnchor`, the web's Yjs relative positions, so phone and web quotes find each other). Read-only once the owner's plan lapses. Updates live over Realtime (RLS); marked read while open. Through `/api/v1/notes/:id/chat` (+ `/media`, `/read`) and `/api/v1/chat/:messageId` (+ `/media`), the web's `chatActions` run as the bearer user. Voice messages recorded on the web (WebM/Opus) may not play on iPhones.
- **Notifications** (`src/app/notifications.tsx`): share invites, edits, messages, mentions in the web's wording; unread dot on the rail's bell; tapping opens my own note, or the shared note by its link. Push is v1.1.
- **PDF and print** (the "…" menus): the editor's own HTML of the note (`exportHtml`), printed with `expo-print` (its dialog also offers Save as PDF) or written to a PDF and shared (`expo-sharing`).
- **Native changes:** `expo-print`, `expo-sharing` (bridge 4); then `expo-image-picker`, `expo-image-manipulator`, `expo-image`, `expo-audio`, `@react-native-community/datetimepicker` (bridge 5): a new APK is needed. Photo library and microphone permission texts are in `app.json`.
- **Server:** needs this branch's `/api/v1` (sharing + link, shared + prefs/order, collab, config, chat routes) and migrations `20261202000000_presence_broadcast_read.sql`, `20261203000000_realtime_role_grants.sql`, `20261203000001_yjs_private_channels.sql`.

## Versions and builds

See docs/mobile/PLAN.md, "Versions". In short: `npm run mobile:version patch -- --note "What changed."` before every APK (it commits, tags `app-vX.Y.Z` and pushes the tag), then `npm run mobile:apk:prod`, which takes the next build number, adds the build's line to `CHANGELOG.md` and names the file `JustNoted-prod-X.Y.Z-bN.apk`. Commit `build-number.json` and `CHANGELOG.md` afterwards. Settings › About shows the version, build and commit.

## Standalone APK (no EAS cloud, no Metro, no cable)

A release APK built in WSL with Gradle: the JavaScript bundle is embedded, so the app runs on its own; copy it to the phone and install it.

```sh
npm run mobile:apk:lan     # the local stack on this PC, over Wi-Fi
npm run mobile:apk:prod    # production: the standalone app (sync degrades gracefully until /api/v1 is deployed)
```

Output: **`apps/mobile/build/apk/JustNoted-<lan|prod>-<version>.apk`** (gitignored). It holds all four CPU architectures (~110 MB); `APK_ABIS=arm64-v8a npm run mobile:apk:lan` builds only the one current phones use (much smaller, quicker to build). The script also prints the Windows path (`\\wsl.localhost\Ubuntu\home\…\apps\mobile\build\apk\…`). A clean release build takes several minutes; the script regenerates `android/` for the variant (`expo prebuild --clean`) and puts it back to the dev build afterwards, so `npm run mobile:android` still builds the dev client.

What the script does: builds the editor bundle; runs `expo prebuild` with `APP_VARIANT` (`app.config.js`); runs `./gradlew assembleRelease` with `EXPO_NO_DOTENV=1` and every `EXPO_PUBLIC_*` value passed explicitly (`.env.local` can't override them); signs with the upload key (Gradle properties `JUSTNOTED_UPLOAD_*` in `~/.gradle/gradle.properties`, applied by `plugins/with-release-signing.js`); copies the APK out.

### The signing key: back it up

Signing uses the upload key **`~/.justnoted/keystore/justnoted-release.jks`** (outside the repo, never in git), with its location and passwords as Gradle properties in **`~/.gradle/gradle.properties`**, the same pattern as the other apps:

```
JUSTNOTED_UPLOAD_STORE_FILE=/home/<you>/.justnoted/keystore/justnoted-release.jks
JUSTNOTED_UPLOAD_STORE_PASSWORD=...
JUSTNOTED_UPLOAD_KEY_ALIAS=justnoted
JUSTNOTED_UPLOAD_KEY_PASSWORD=...
```

Without them a release build stops with that explanation rather than signing with the debug key. **Back up the keystore and those four lines** (an encrypted backup or your password manager). Android only installs an update over an installed APK if it's signed with the same key; lose it and you have to uninstall (losing the app's local data) before installing a new build. This key is for your sideloaded builds; store builds get signed by EAS (PLAN.md milestone g).

### LAN build (`mobile:apk:lan`)

- **Package `com.madstonedev.justnoted.lan`, named "JustNoted LAN"**, so it installs next to the dev build and, later, the store app. The badge shows **LAN**. Turnstile uses Cloudflare's always-pass test key; local Supabase has captcha off.
- **Points at** `http://<LAN IP>:3050` (the API, `npm run dev:local-stack`) and `http://<LAN IP>:54321` (local Supabase). Plain http is allowed in this build only (a config plugin; the production build never gets it).
- **The LAN IP** is detected from WSL's network interfaces (in mirrored networking mode WSL sees Windows' adapters): it prefers `192.168.x.x`, then `172.16–31.x.x`, then `10.x.x.x`, and skips loopback, WSL's own `10.255.x.x`, Docker bridges and link-local. The script prints what it found and what it chose. If it picks the wrong one (a VPN adapter, say), set it: `LAN_IP=192.168.0.8 npm run mobile:apk:lan`. **The address is built into the APK:** if the PC's IP changes, rebuild, or better, give the PC a fixed address (a DHCP reservation in the router).

**Letting the phone in (once).** In an **admin PowerShell** on Windows:

```powershell
# 1. WSL (mirrored networking): the web/API server runs inside WSL on 3050.
New-NetFirewallHyperVRule -Name JustNotedLAN -DisplayName "JustNoted local stack (WSL)" -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol TCP -LocalPorts 3050,54321
# 2. Windows Defender Firewall: Docker Desktop publishes Supabase (54321) on Windows itself.
New-NetFirewallRule -DisplayName "JustNoted local stack" -Direction Inbound -Protocol TCP -LocalPort 3050,54321 -Action Allow -Profile Private
```

- Your Wi-Fi network must be a **Private** network in Windows (Settings › Network & internet › Wi-Fi › your network › Network profile type: Private); rule 2 only applies there, on purpose.
- WSL is already in mirrored mode with `hostAddressLoopback=true` (`C:\Users\<you>\.wslconfig`); nothing to change there. (`wsl --shutdown` after any `.wslconfig` change.)
- A VPN on the PC (there's a `10.2.0.2` adapter here) can block LAN traffic: allow "LAN access" in the VPN client, or pause it.
- To remove the rules later: `Remove-NetFirewallHyperVRule -Name JustNotedLAN; Remove-NetFirewallRule -DisplayName "JustNoted local stack"`.

**Check from the phone** (its browser, same Wi-Fi), before installing: `http://192.168.0.8:3050/api/health` should answer, and `http://192.168.0.8:54321/auth/v1/health` should answer `{"message":"No API key found in request"}` (that's Supabase, reachable). If they time out, it's the firewall, the network profile or the VPN.

**Run it:** the local stack up (`npx supabase start`, the Valkey container) and `npm run dev:local-stack` running (it listens on `0.0.0.0:3050`). Codes arrive in Mailpit (http://127.0.0.1:54324 on the PC). Release builds don't print the dev `[env]`/`[auth]` logs; the LAN badge and its tap-for-details show where it points.

### Production build (`mobile:apk:prod`): the standalone app

- **Output:** `apps/mobile/build/apk/JustNoted-prod-<version>.apk`. Package `com.madstonedev.justnoted`, named "JustNoted", no badge (release builds show it only off production).
- **Runs on the phone alone, offline-first.** Without signing in: notes live on the device, no network needed at all, nothing on launch talks to a server. Signed in: every change is saved on the phone first and synced from a queue.
- **Signing in is optional and points at production** (Supabase URL, anon key and the real Turnstile key from `apps/mobile/.env.local`, `eas env:pull`; API `https://justnoted.app` unless `.env.local` sets `EXPO_PUBLIC_API_URL`). Sign-in needs a connection (the email code and the captcha).
- **Until `/api/v1` is deployed** (today it's only on `mobile/dev`; production answers 404): your account's notes load (read straight from Supabase), and your changes to them are saved on the phone and **wait in the queue**. They don't show "Sync problem"; the note's cloud icon and Settings say the server isn't ready yet. They go up by themselves once it is: the app asks again every few minutes and whenever you come back to it. The build script reports which state production is in, but builds either way.
- Same package as the dev build (`com.madstonedev.justnoted`) and a different signing key: on a phone with the dev build installed, uninstall it first (that deletes the dev build's local data).

### Installing the APK on the phone

1. Copy it over: `explorer.exe apps/mobile/build/apk` opens the folder in Windows; drag the APK to the phone (USB file transfer), or put it in a cloud drive / send it to yourself.
2. On the phone, open it from Files (Samsung: My Files › Downloads). Allow "Install unknown apps" for that app when asked. Play Protect may warn about an unknown developer: More details › Install anyway.
3. A newer build installs over the old one (same key, same package) and keeps its data.

## Which milestones need an iOS cloud build

There's no Mac here, so every iOS binary other than Expo Go is an EAS cloud build. Android never needs the cloud (local builds above). JavaScript changes never need a new build; only native modules, entitlements or `app.json` native config do. Expo Go SDK 58 includes (checked) react-native-webview, react-native-keyboard-controller, @react-native-community/netinfo, expo-sqlite, expo-secure-store, expo-haptics, expo-local-authentication, expo-image-picker, expo-audio, expo-sharing, expo-blur and expo-screen-capture. It does **not** include react-native-purchases (RevenueCat), react-native-mmkv, op-sqlite or any share-extension plugin, and it can't carry your own entitlements (App Groups, Associated Domains, In-App Purchase, push).

| Milestone | iOS cloud build? | Why |
|---|---|---|
| (a) sign-in, list | **No** | Expo Go (above) |
| (b) editing, sync | **No** | Everything (b) added natively ships in Expo Go SDK 58: react-native-webview, keyboard-controller, gesture-handler, reanimated + worklets, NetInfo, expo-haptics, react-native-svg, expo-sqlite. No `op-sqlite`, no MMKV. The §2 editor gate is a WKWebView + system keyboard test, which Expo Go exercises the same way |
| (c) offline, conflicts | **No** | Nothing new native. The WebView-death test uses the hidden dev action (the Xcode route needs a Mac anyway) |
| (d) notebooks, tags, history | **No** | image picker, file system, sharing are in Expo Go |
| (e) sharing, live collab | **No** | Collab runs in the WebView; chat audio/images use expo-audio / image picker |
| (f) in-app purchase | **Yes: first iOS dev build** | RevenueCat isn't in Expo Go (there it only runs a mock "preview" mode, good for building the paywall UI), and StoreKit sandbox purchases need a signed app with the `com.madstonedev.justnoted` ID and the In-App Purchase capability |
| v1 native features (§6) | **Same build as (f)** | Share extension + App Group, universal links (Associated Domains), Sentry native crash reports, and checking Face ID with the real app name all need your own binary |
| (g) TestFlight | **Yes: production build** | App Store builds must be signed for distribution |
| (h) submission | **Usually no** | Submit the (g) build if nothing native changed since; otherwise one more |

To keep iOS cloud builds to about **three** (one dev build, one production build, one spare for a native fix):
1. Build (a)–(e) in Expo Go on the iPhone and in Expo Go or local dev builds on Android.
2. Before the first iOS build, land **every** v1 native piece together: RevenueCat, the share extension and App Group, Associated Domains, Sentry, final icon and splash, permission strings. Verify the config on Android locally first (`npm run mobile:android` runs the same config plugins), so the iOS build is right first time. Push notifications are v1.1 (Q6), so leave `expo-notifications` and its entitlement out until then.
3. Register the iPhone (`eas device:create`) a few days before that build; new Apple memberships can take a while to accept devices.
4. After (g), ship JavaScript-only fixes without rebuilding, if wanted, via EAS Update (a hosted service, not a build), or simply include them in the one production build for (h).
