# The first iOS build

The iOS app is the same code as Android. Everything below is set up in the
repo; what's left is Apple accounts, keys and the build itself. No Mac is
needed: EAS builds in the cloud, and the upload to TestFlight uses an App
Store Connect API key.

## What's configured (in the repo)

| | Where | Value |
|---|---|---|
| Bundle ID | `apps/mobile/app.json` › `ios.bundleIdentifier` | `com.madstonedev.justnoted` |
| Version / build | `apps/mobile/package.json`, `build-number.json` (via `app.config.js`; `eas.json` `appVersionSource: local`) | e.g. 0.5.x (build N). `npm run mobile:ios` takes the next build number, like the Android builds; a number is never reused across Android and iOS |
| Build profile | `apps/mobile/eas.json` › `build.production` | store distribution, Node 22, `APP_VARIANT=prod`, `EXPO_PUBLIC_BACKEND=production`, the EAS **production** environment's variables |
| Editor bundle | `apps/mobile/package.json` › `eas-build-post-install` | EAS uploads the working tree without git-ignored files, so the generated `editor-html.generated.ts` is built on the build server |
| Encryption export | `ios.config.usesNonExemptEncryption: false` | `ITSAppUsesNonExemptEncryption = NO` in Info.plist: HTTPS only, no export compliance question per build |
| Permission strings | `app.json` plugins | Photos (`NSPhotoLibraryUsageDescription`): chat pictures and notebook covers. Microphone (`NSMicrophoneUsageDescription`): recording and speaking, worded to be true whether or not Speak a note is switched on (the same text on expo-audio, expo-image-picker and expo-speech-recognition: the last plugin wins, and a `false` on one removes it). Speech recognition (`NSSpeechRecognitionUsageDescription`): speaking a note, on the phone only. No camera, Face ID, location, contacts or tracking |
| Background modes | expo-audio `enableBackgroundPlayback: false` | none (App Review rejects an `audio` background mode the app doesn't use) |
| Icon | `apps/mobile/assets/icon.png` | 1024×1024, RGB with no transparency (App Store rule). Made by `scripts/generate-app-icons.py` |
| Splash | `expo-splash-screen` plugin in `app.json` | `splash-icon.png` on the brand colour, same in dark mode |
| iPhone only | `ios.supportsTablet: false` | |
| In-app purchase | `react-native-purchases` (RevenueCat) **pinned to 11.1.1**: 12.x installs on iOS through Swift Package Manager only (its `PurchasesHybridCommon` 21.x pod isn't on CocoaPods, which went read-only in December 2026), and this Expo app builds with CocoaPods. Don't upgrade it until the app moves to SPM | key `EXPO_PUBLIC_REVENUECAT_IOS_KEY` (`iap-setup.md`). **Without it** the build works and sells nothing: no Get Scribe in Settings, Plan or the share sheet, no prices, no Restore purchases |
| Crash reports | `@sentry/react-native` | `EXPO_PUBLIC_SENTRY_DSN`; empty = off |
| Account deletion, restore purchases, terms, licences | in the app | App Review guidelines 5.1.1(v) and 3.1.1 |

Platform-specific code has an iOS path everywhere: haptics (Taptic Engine;
the Android vibrator module `modules/jn-haptics` is Android-only and never
loaded on iOS), speech to text (`modules/jn-speech`, needs the iOS 26 SDK to build), background time to finish a sync (`modules/background-time`,
iOS only), keyboard avoidance, the date picker and Manage subscription.

`npm run mobile:ios -- --dry-run` checks the version and prints what it would run.

## What you need first (once)

1. **Apple Developer Program** membership, active.
2. **App Store Connect › Apps › +**: a new iOS app with bundle ID
   `com.madstonedev.justnoted` (register the ID under Certificates, IDs &
   Profiles › Identifiers first if it isn't offered; EAS also registers it on
   the first build). Any SKU, e.g. `justnoted-ios`.
3. **An App Store Connect API key** (Users and Access › Integrations › App
   Store Connect API › Team Keys, role **App Manager** or Admin). The `.p8` goes
   outside the repo at `~/.justnoted/apple/AuthKey_EAS.p8` (`chmod 600` it).
   Its Key ID and the Issuer ID go in **`apps/mobile/.env.asc.local`**
   (git-ignored; copy `apps/mobile/.env.asc.example`):
   ```
   EXPO_ASC_KEY_ID=ABC123DEFG
   EXPO_ASC_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
   ```
4. **The EAS production environment** (the build servers read it instead of
   `.env.local`). It has `EXPO_PUBLIC_SUPABASE_URL`,
   `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_TURNSTILE_SITE_KEY` and
   `EXPO_PUBLIC_TURNSTILE_BASE_URL`; `eas.json` adds `EXPO_PUBLIC_BACKEND`.
   Later: `EXPO_PUBLIC_REVENUECAT_IOS_KEY` (purchases) and
   `EXPO_PUBLIC_SENTRY_DSN` (crash reports), with
   `npx eas-cli@latest env:create --environment production` in `apps/mobile`.
   Check with `npx eas-cli@latest env:list --environment production`.

## Building (EAS cloud, no Mac)

```
npm run mobile:version patch -- --note "First iOS build (TestFlight)."
npm run mobile:ios
```

Like every build, it takes a new patch version first, then the next build
number. The first run asks you to sign in with your Apple ID (2FA) and to
choose the team. Answer **Yes** to letting EAS create and manage the
**distribution certificate** and **provisioning profile**. It then uploads the
project and builds; a free EAS plan queues for a while, and a build takes
about 15–25 minutes. Later builds reuse the certificates and don't ask.

Afterwards commit `apps/mobile/build-number.json` and `CHANGELOG.md`.

## Submitting to TestFlight

```
npm run mobile:ios:submit
```

It reads the key ID and issuer ID from `apps/mobile/.env.asc.local`, checks
that the `.p8` is there (never opening it), and runs
`eas submit -p ios --profile production --latest`: no Apple ID sign-in. It finds
the App Store Connect app by `eas.json` › `submit.production.ios.ascAppId`
(`6847377501`, the app's Apple ID in App Information); without it, EAS looks
the app up by bundle ID, which needs an Apple ID sign-in and fails when the
command can't prompt. `-- --id <EAS build id>` or
`-- --path <file>.ipa` submits a particular build.

After Apple processes the build (5–30 minutes), add yourself to an
**internal testing** group in TestFlight and install it with the TestFlight
app. Commit `apps/mobile/CHANGELOG.md` (the script adds the upload line).

## On a Mac (optional)

With Xcode 16+, Node 22 and CocoaPods: `npm run mobile:ios -- --local`
builds the same recipe on the Mac into a signed `.ipa`; submit it with
`npm run mobile:ios:submit -- --path <file>.ipa`. To run on a cable-connected
iPhone during development: `cd apps/mobile && npx expo run:ios --device`.

## Before submitting for review (not needed for TestFlight internal testing)

- App Privacy answers: `store-privacy.md`.
- Screenshots (6.9" iPhone), description, keywords, support URL
  (`https://justnoted.app/contact`), privacy policy URL.
- Real terms on `/terms` (still the placeholder), or the standard Apple EULA
  link in the description.
- Sign-in for App Review: a demo account in App Review Information (the app
  signs in with an emailed code, so give them an account that works, or
  explain that the app is fully usable without signing in).
- If the subscriptions are live: the RevenueCat iOS key in the EAS production
  environment, the products attached to the version, and a new build.
