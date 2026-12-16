# In-app purchase (milestone f): what to set up, in order

_Written 2026-12-04 with app 0.5.0; product IDs updated 2026-12-05 (Play `justnoted_scribe`). Code: `src/lib/subscription-sources.ts`, `src/lib/revenuecat.ts`,
`src/lib/billing-status.ts`, `src/app/api/webhooks/revenuecat`, `src/app/api/v1/billing/*`,
`apps/mobile/src/billing/*`, `apps/mobile/src/app/plan.tsx`, `apps/mobile/src/app/scribe.tsx`._

## The names everything uses

| What | Value |
|---|---|
| Android package / iOS bundle ID | `com.madstonedev.justnoted` |
| Google Play subscription | product ID `justnoted_scribe`, base plans `monthly` (1 month, **A$6.99**) and `yearly` (1 year, **A$69.99**). RevenueCat shows them as `justnoted_scribe:monthly` / `justnoted_scribe:yearly` |
| App Store subscriptions | group **Scribe**; product IDs `justnoted_scribe_monthly` (1 month, **A$6.99**) and `justnoted_scribe_yearly` (1 year, **A$69.99**), same level. Apple product IDs can never be reused, even after deletion, so type them exactly |
| RevenueCat entitlement | `scribe` (not `justnoted_scribe`), attached to all four products |
| RevenueCat offering | `default` (current), packages **Monthly** (`$rc_monthly`) and **Annual** (`$rc_annual`) |
| RevenueCat app user ID | the Supabase user id (the app logs in with it; nothing to set up) |
| Webhook URL | `https://justnoted.app/api/webhooks/revenuecat` |
| Stripe (web) | unchanged: A$7 / A$70 |

## Server settings (Coolify, runtime; restart after changing)

| Variable | What |
|---|---|
| `REVENUECAT_WEBHOOK_SECRET` | A long random string (`openssl rand -hex 32`). The same value goes in RevenueCat's webhook "Authorization header value" |
| `REVENUECAT_SECRET_API_KEY` | RevenueCat secret API key (V1, starts `sk_`). The server re-reads subscribers with it. Never put it in the app |
| `IAP_ANDROID` | `1` = sell Scribe in the Android app. Unset = no paywall, prices or buy buttons in the app |
| `IAP_IOS` | `1` = sell Scribe in the iOS app (TestFlight testing, App Review and launch) |
| `REVENUECAT_ALLOW_SANDBOX` | `1` while testing: Play license-tester and Apple sandbox/TestFlight purchases count. **Remove at launch**, or TestFlight testers get Scribe free |

Existing store subscribers keep syncing when `IAP_*` is off: the flags only hide buying.

## App settings (`apps/mobile/.env.local`, then a new build)

| Variable | What |
|---|---|
| `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` | RevenueCat public SDK key for the Play app (starts `goog_`). Public by design |
| `EXPO_PUBLIC_REVENUECAT_IOS_KEY` | RevenueCat public SDK key for the App Store app (starts `appl_`) |

Without the key a build works normally and the Scribe screen says buying isn't available.

---

## Checklist

### A. Server first (nothing changes for anyone until the flags are on)

1. **Run the migration in production**: Supabase dashboard › SQL Editor › paste and run
   `supabase/migrations/20261204000000_subscription_sources.sql`. It creates `subscription_sources`,
   widens `subscriptions.plan_source`, and backfills one row per existing subscription. Check:
   `select source, count(*) from subscription_sources group by 1;` matches
   `select plan_source, count(*) from subscriptions group by 1;`.
   Do this **before** deploying: the new Stripe webhook writes to that table.
2. **Merge `prelaunch/playwright-and-b7` into `main`** and let Coolify deploy. Then
   `curl https://justnoted.app/api/v1/config` shows `"iap":{"ios":false,"android":false}`.

### B. Google Play

3. **Payments profile**: Play Console › Settings (Setup) › Payments profile: create or link your merchant
   payments profile (business details, bank account, tax). Subscriptions can't be created without it.
4. **The app in Play Console** (if it isn't there yet): Create app, package `com.madstonedev.justnoted`,
   free, app (not game).
5. **Upload the test-track build** (this is what unlocks subscriptions): Testing › Internal testing ›
   Create new release › upload `apps/mobile/build/apk/JustNoted-prod-0.4.3-b4.aab`. Accept
   Google-managed app signing (Play App Signing) when asked; the bundle is signed with your upload key
   (`~/.justnoted/keystore/justnoted-release.jks`). Add yourself (and testers) to the internal testers
   list, roll out the release. Internal testing has no review.
   Play only lets you create subscriptions once a bundle with the billing library is uploaded; 0.4.3 has it.
6. **Create the subscription**: Monetise › Products › Subscriptions › Create subscription: product ID
   `justnoted_scribe`, name "Scribe". Add base plan `monthly` (auto-renewing, billing period 1 month, price
   A$6.99 in Australia, "Update other countries' prices" from it) and base plan `yearly` (1 year,
   A$69.99). **Activate** both base plans. No free trial or offers. Leave grace period and account hold
   at Play's defaults (the server treats grace as still Scribe).
7. **License testers**: Settings › License testing: add the Google accounts you'll test with
   (licence response "RESPOND_NORMALLY"). Their purchases are free test purchases and renew fast
   (monthly ≈ every 5 minutes, cancelled after 6 renewals).
8. **Service account for RevenueCat**: in Google Cloud (any project): enable the *Google Play Android
   Developer API* and *Cloud Pub/Sub API*; create a service account; create a JSON key. In Play Console ›
   Users and permissions › Invite user: the service account's email, app permissions *View app
   information*, *View financial data*, *Manage orders and subscriptions*. (Google can take up to
   36 hours before these credentials work; RevenueCat shows "valid" when they do.)

### C. RevenueCat

9. **Project**: create a project "JustNoted". Project settings › General › **Transfer behaviour: "Keep
   with original App User ID"** (decision Q12: a store subscription can't unlock a second account).
10. **Play app**: Apps › + New › Google Play Store: package `com.madstonedev.justnoted`, upload the
    service-account JSON from step 8. Then **Google developer notifications**: connect, copy the Pub/Sub
    topic RevenueCat shows, and paste it in Play Console › Monetisation setup › Real-time developer
    notifications (send a test notification there).
11. **Products, entitlement, offering**: Product catalog › Products: import `justnoted_scribe:monthly`
    and `justnoted_scribe:yearly` from Play. Entitlements › + `scribe`, attach both products. Offerings ›
    + `default` (make it current), packages **Monthly** → `justnoted_scribe:monthly`, **Annual** →
    `justnoted_scribe:yearly`.
12. **API keys**: Project settings › API keys:
    - the **Play app's public SDK key** (`goog_…`) → `apps/mobile/.env.local` as
      `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY`;
    - a **secret API key, V1** (`sk_…`) → Coolify `REVENUECAT_SECRET_API_KEY`.
13. **Webhook**: generate the secret (`openssl rand -hex 32`) and set Coolify
    `REVENUECAT_WEBHOOK_SECRET`. In RevenueCat › Integrations › Webhooks › + Add: URL
    `https://justnoted.app/api/webhooks/revenuecat`, Authorization header value = the same secret,
    environment **Production and Sandbox**, all events, all apps. Save, then **Send test event**: it must
    show 200 (401 = the secret differs; 500 = a Coolify variable is missing).

### D. Switch it on for Android and test

14. **Coolify**: set `IAP_ANDROID=1` and `REVENUECAT_ALLOW_SANDBOX=1`, restart. Check
    `curl https://justnoted.app/api/v1/config` shows `"android":true`.
15. **A build with the key**: after step 12, build the next APK (`npm run mobile:version patch` then
    `npm run mobile:apk:prod`, or ask Claude). Install it (or the internal-testing release from
    `npm run mobile:release`, see play-release.md) on a phone signed into a license-tester Google account, and run the
    phone test list.

### E. Apple (can run alongside B–D; iOS buying is tested in milestone (g))

16. **Paid Apps Agreement**: App Store Connect › Business: sign it, add bank and tax details (the
    ABN/GST question, Q20). Apple won't accept in-app purchases until it's active.
17. **Small Business Program**: enrol (15%).
18. **App record**: My Apps › + New App, bundle ID `com.madstonedev.justnoted` (In-App Purchase is on by
    default for the identifier).
19. **Subscriptions**: the app › Monetisation › Subscriptions: group **Scribe**;
    `justnoted_scribe_monthly` (1 month) and `justnoted_scribe_yearly` (1 year) at the same level; price A$6.99 / A$69.99 with Australia as
    the base country (let Apple equalise the rest); display name and description; a review screenshot of
    the app's Scribe screen. They go to review with the first iOS build that contains them.
20. **In-App Purchase key**: Users and Access › Integrations › In-App Purchase › generate a key (.p8).
    In RevenueCat › + New › App Store app: bundle ID, upload the .p8 with its Key ID and Issuer ID. Copy
    RevenueCat's **App Store Server Notifications** URL into the app's App Information › App Store Server
    Notifications (Production and Sandbox, version 2). Import `justnoted_scribe_monthly` / `justnoted_scribe_yearly`,
    attach them to entitlement `scribe` and to the `default` offering's Monthly / Annual packages.
21. **iOS key**: the App Store app's public SDK key (`appl_…`) → `apps/mobile/.env.local` as
    `EXPO_PUBLIC_REVENUECAT_IOS_KEY` (the EAS build in (g) needs it too: `eas env:create`).
22. **Sandbox testers**: Users and Access › Sandbox › Test accounts.
23. **Switch it on for iOS**: Coolify `IAP_IOS=1` (with `REVENUECAT_ALLOW_SANDBOX=1` while testing), restart.
    Check `curl https://justnoted.app/api/v1/config` shows `"ios":true`. It's needed for TestFlight testing
    too (without it the app shows no Get Scribe, prices or Restore), and it must stay on for App Review,
    which reviews the subscriptions with the build. Before that the App Store has no iOS users, so it's safe on.
    TestFlight purchases are sandbox purchases: they renew fast (monthly ≈ every 5 minutes) and cost nothing.

### F. At launch

24. Remove `REVENUECAT_ALLOW_SANDBOX` in Coolify and restart.

---

## How it works (short)

- `subscription_sources` has one row per user per source (`stripe`, `manual`, `app_store`,
  `play_store`); each source only writes its own row. `subscriptions` (what every gate reads) is
  recomputed from them: Scribe if any source is active; if the owning source lapses while another is
  active, ownership moves and the account stays Scribe; Draft only when none is active.
- The server counts a store purchase as Scribe when it's the `scribe` entitlement's product or its ID starts
  `justnoted_scribe` (`src/lib/revenuecat.ts`). A product named anything else won't give Scribe, so keep
  new store products on that prefix and attached to the entitlement.
- The RevenueCat webhook ignores the event body and re-reads the subscriber from RevenueCat's API, so a
  late or repeated event can't put the plan in the wrong state. The app calls `POST /api/v1/billing/sync`
  right after a purchase or restore, so Scribe shows at once.
- No double billing: the app asks `GET /api/v1/billing/status` before showing any buy button (anyone
  with Scribe from any source gets none); the web's checkout already refuses anyone with Scribe,
  including store plans. With two paying sources active anyway (a race), the server logs
  `[billing] ALERT user … has Scribe from more than one source` so you can ask them to cancel one.
- Cancelling in a store keeps Scribe until the paid period ends (the store and RevenueCat report it as
  active until then; the app shows "Cancelled. Scribe until …").
