# JustNoted mobile (Expo)

Milestone (a) of `docs/mobile/PLAN.md`: email-code sign-in, the notes list read from Supabase under RLS (sorted like the web), pull-to-refresh, a read-only note view, light and dark theme from the redesign tokens.

- Expo SDK 58, React Native 0.88, React 19.3, Expo Router (`src/app/`)
- Bundle ID / package: `app.justnoted`
- Shared code: `@justnoted/core` (`packages/core`)

## Layout

```
src/app/_layout.tsx      root stack; signed-in vs signed-out screens (Stack.Protected)
src/app/sign-in.tsx      email → 6-digit code (Turnstile captcha, as on the web)
src/app/index.tsx        notes list, pull to refresh, sign out
src/app/note/[id].tsx    read-only plain-text note
src/lib/supabase.ts      supabase-js client + session storage + AppState refresh
src/lib/encrypted-storage.ts  AES-GCM session storage: key in SecureStore, ciphertext in SQLite
src/lib/notes.ts         the web's notes query + core's filterAndSortNotes
src/components/turnstile.tsx  Cloudflare Turnstile in a WebView
src/theme/               redesign tokens (keep in step with src/app/globals.css)
```

## Commands (from the repo root)

```sh
npm install                      # installs every workspace
npm run mobile:go                # expo start --go (dev server for Expo Go)
npm run mobile                   # expo start (dev server for a dev build)
npm run mobile:android           # expo run:android (local Android dev build, see below)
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
- The app runs inside Expo Go: Expo Go's name, icon and bundle ID, not `app.justnoted`. `app.json` plugins and native config are ignored.
- SecureStore keys live in Expo Go's keychain, so the session survives only as long as Expo Go stays installed. Fine for development.
- **Expo Go only runs the newest SDK.** When SDK 59 reaches the stores (a 59 canary already exists), the iOS Expo Go stops opening this project until it is upgraded (`npx expo install expo@^59 --fix` in `apps/mobile`, then re-check). On Android you can install an older Expo Go from expo.dev/go; on iOS you can't.

## Local Android builds in WSL (no EAS cloud)

Needed once a milestone adds a native module Expo Go lacks (see the table below), or to test the real `app.justnoted` package. Two ways, both on this machine:

- **`npm run mobile:android`** (`expo run:android`): no Expo account needed. Generates `apps/mobile/android/` (gitignored; regenerated from `app.json`, never edit it by hand), builds a debug APK with Gradle, installs it on the connected phone, sets up `adb reverse` so the phone reaches Metro through adb (no Wi-Fi/firewall issue), and starts the dev server. Signed with the debug key.
- **`npx eas-cli@latest build --local -p android --profile development`**: same recipe as the EAS cloud build, run on your PC (no cloud build minutes). Needs `eas login`; signs with the EAS-managed keystore and writes `build-<timestamp>.apk` in `apps/mobile` (gitignored). Use this for `preview`/`production` builds you want to share or upload to Play.

The two are signed with different keys, so one can't update the other: `adb uninstall app.justnoted` first (that also clears the stored session).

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

## Which milestones need an iOS cloud build

There's no Mac here, so every iOS binary other than Expo Go is an EAS cloud build. Android never needs the cloud (local builds above). JavaScript changes never need a new build; only native modules, entitlements or `app.json` native config do. Expo Go SDK 58 includes (checked) react-native-webview, react-native-keyboard-controller, @react-native-community/netinfo, expo-sqlite, expo-secure-store, expo-haptics, expo-local-authentication, expo-image-picker, expo-audio, expo-sharing, expo-blur and expo-screen-capture. It does **not** include react-native-purchases (RevenueCat), react-native-mmkv, op-sqlite or any share-extension plugin, and it can't carry your own entitlements (App Groups, Associated Domains, In-App Purchase, push).

| Milestone | iOS cloud build? | Why |
|---|---|---|
| (a) sign-in, list | **No** | Expo Go (above) |
| (b) editing, sync | **No**, if we stay on Expo Go modules | WebView editor, keyboard-controller, NetInfo, expo-sqlite are all in Expo Go. Two choices in PLAN.md would break that: `op-sqlite` (§3 fallback) and MMKV for small settings (use expo-sqlite's kv-store / SecureStore instead). The §2 editor gate is a WKWebView + system keyboard test, which Expo Go exercises the same way |
| (c) offline, conflicts | **No** | Nothing new native. The WebView-death test uses the hidden dev action (the Xcode route needs a Mac anyway) |
| (d) notebooks, tags, history | **No** | image picker, file system, sharing are in Expo Go |
| (e) sharing, live collab | **No** | Collab runs in the WebView; chat audio/images use expo-audio / image picker |
| (f) in-app purchase | **Yes: first iOS dev build** | RevenueCat isn't in Expo Go (there it only runs a mock "preview" mode, good for building the paywall UI), and StoreKit sandbox purchases need a signed app with the `app.justnoted` ID and the In-App Purchase capability |
| v1 native features (§6) | **Same build as (f)** | Share extension + App Group, universal links (Associated Domains), Sentry native crash reports, and checking Face ID with the real app name all need your own binary |
| (g) TestFlight | **Yes: production build** | App Store builds must be signed for distribution |
| (h) submission | **Usually no** | Submit the (g) build if nothing native changed since; otherwise one more |

To keep iOS cloud builds to about **three** (one dev build, one production build, one spare for a native fix):
1. Build (a)–(e) in Expo Go on the iPhone and in Expo Go or local dev builds on Android.
2. Before the first iOS build, land **every** v1 native piece together: RevenueCat, the share extension and App Group, Associated Domains, Sentry, final icon and splash, permission strings. Verify the config on Android locally first (`npm run mobile:android` runs the same config plugins), so the iOS build is right first time. Push notifications are v1.1 (Q6), so leave `expo-notifications` and its entitlement out until then.
3. Register the iPhone (`eas device:create`) a few days before that build; new Apple memberships can take a while to accept devices.
4. After (g), ship JavaScript-only fixes without rebuilding, if wanted, via EAS Update (a hosted service, not a build), or simply include them in the one production build for (h).
