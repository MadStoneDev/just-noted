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
npm run mobile                   # expo start (dev server for the dev build)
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
