# The first iOS build

The iOS app is the same code as Android. Everything below is set up in the
repo; what's left is Apple accounts, keys and the build itself.

## What's configured (in the repo)

| | Where | Value |
|---|---|---|
| Bundle ID | `apps/mobile/app.json` › `ios.bundleIdentifier` | `com.madstonedev.justnoted` |
| Version / build | `apps/mobile/package.json`, `build-number.json` (via `app.config.js`; `eas.json` `appVersionSource: local`) | e.g. 0.5.x (build N); a build number is never reused across Android and iOS |
| Icon | `apps/mobile/assets/icon.png` | 1024×1024, no transparency (App Store rule). Made by `scripts/generate-app-icons.py`; replace it with designed art whenever you like |
| Splash | `expo-splash-screen` plugin in `app.json` | `splash-icon.png` on the canvas colour, dark variant for dark mode |
| Permission strings | `app.json` plugins | Photos: chat pictures and notebook covers. Microphone: voice messages. No camera, location, contacts or tracking |
| Encryption export | `ios.config.usesNonExemptEncryption: false` | HTTPS only: no export compliance questions per build |
| iPhone only | `ios.supportsTablet: false` | |
| In-app purchase | `react-native-purchases` (RevenueCat) | key `EXPO_PUBLIC_REVENUECAT_IOS_KEY`; products `justnoted_scribe_monthly` / `_yearly`, entitlement `scribe` (`iap-setup.md`) |
| Crash reports | `@sentry/react-native` plugin | `EXPO_PUBLIC_SENTRY_DSN`; uploading source maps is optional (`SENTRY_AUTH_TOKEN`) |
| Account deletion, restore purchases, terms, licences | in the app | App Review guidelines 5.1.1(v) and 3.1.1 |

Every feature is cross-platform: there are iOS paths for the editor WebView
recovery, haptics and Manage subscription (`Purchases.showManageSubscriptions`).

## What you need first (once)

1. **Apple Developer Program** membership, active.
2. **App Store Connect › Apps › +**: a new app with bundle ID
   `com.madstonedev.justnoted` (register the ID under Certificates, IDs &
   Profiles › Identifiers first if it isn't offered). Note the app's
   **Apple ID** (a number): `eas submit` asks for it as `ascAppId`.
3. The **subscriptions** and the **RevenueCat iOS app** from
   `iap-setup.md` (App Store part). Without the key the app builds fine and
   shows buying as unavailable.
4. **The EAS production environment variables**, which the build servers
   read instead of `.env.local`:
   ```
   cd apps/mobile
   npx eas-cli@latest login
   npx eas-cli@latest env:push --environment production --path .env.local
   npx eas-cli@latest env:list --environment production
   ```
   They must include `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`,
   `EXPO_PUBLIC_TURNSTILE_SITE_KEY`, `EXPO_PUBLIC_REVENUECAT_IOS_KEY` and
   `EXPO_PUBLIC_SENTRY_DSN`. Add `EXPO_PUBLIC_BACKEND=production` too.

## Option A: EAS Build in the cloud (no Mac needed; recommended)

```
npm run mobile:version patch -- --note "First iOS build"   # new version, as for every build
npm run mobile:ios                                         # = node scripts/build-ios.mjs
```

The first run asks you to sign in with your Apple ID (2FA). Let EAS create
and manage the **distribution certificate** and **provisioning profile**
("Yes" to each). It then uploads the committed project and builds. A free
EAS plan queues for a while; a build takes about 15–25 minutes.

Then send it to TestFlight:

```
cd apps/mobile && npx eas-cli@latest submit -p ios --latest
```

It asks for the App Store Connect app (the `ascAppId` from step 2) and
creates an App Store Connect API key the first time. After Apple finishes
processing (5–30 minutes), add yourself to an **internal testing** group in
TestFlight and install it from the TestFlight app. Commit
`apps/mobile/build-number.json` and `CHANGELOG.md` afterwards.

## Option B: on a Mac

On a Mac with Xcode 16+, Node 22 and CocoaPods:

```
git clone … && cd justnoted && npm ci
cp <your>/apps/mobile/.env.local apps/mobile/.env.local
npm run mobile:ios -- --local          # eas build --local: same recipe, builds on the Mac
```

This makes a signed `.ipa` in `apps/mobile`. Upload it with
`npx eas-cli@latest submit -p ios --path <file>.ipa`, or with Apple's
Transporter app. To run on a cable-connected iPhone during development
instead: `cd apps/mobile && npx expo run:ios --device`.

## Before submitting for review (not needed for TestFlight internal testing)

- App Privacy answers: `store-privacy.md`.
- Screenshots (6.9" iPhone), description, keywords, support URL
  (`https://justnoted.app/contact`), privacy policy URL.
- Real terms on `/terms` (still the placeholder), or the standard Apple EULA
  link in the description.
- Sign-in for App Review: a demo account in App Review Information (the app
  signs in with an emailed code, so give them an account that works, or
  explain that the app is fully usable without signing in).
