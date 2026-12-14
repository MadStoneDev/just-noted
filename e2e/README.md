# JustNoted E2E (Playwright)

End-to-end suite for the core flows that must stay green before — and during — the
React Native/Expo mobile build (see `docs/mobile-readiness.md` → "Ready-for-mobile gate").

## Running

```bash
npm install                 # installs @playwright/test
npx playwright install      # one-time: download browsers
npm run test:e2e            # builds + starts the app on :3050 with .env.e2e and runs the suite
npm run test:e2e:ui         # interactive UI mode
```

Against an already-running app, skip the managed server (global-setup still
verifies it isn't built against production):

```bash
E2E_BASE_URL=https://staging.example npm run test:e2e
```

### iPad WebKit

`ipad-*.spec.ts` also run in an `ipad-webkit` project (WebKit, Playwright's iPad
profile) when `PW_WEBKIT=1`. WebKit needs system libraries this dev machine lacks
(installing them needs root), so run that project in Playwright's Docker image
against the app on :3050. Docker Desktop's containers don't share the host's
`localhost`, and the browser bundle points at `localhost:54321`, so forward the
app, Supabase and Valkey ports inside the container first:

```bash
cat > /tmp/fwd.cjs <<'JS'
const net = require("node:net");
for (const port of [3050, 54321, 6380])
  net.createServer((c) => { const u = net.connect(port, "host.docker.internal"); c.pipe(u).pipe(c);
    c.on("error", () => u.destroy()); u.on("error", () => c.destroy()); }).listen(port, "127.0.0.1");
JS
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v $PWD:/repo -v /tmp/fwd.cjs:/fwd.cjs -w /repo \
  mcr.microsoft.com/playwright:v1.65.0-noble bash -c \
  'node /fwd.cjs & sleep 1; PW_WEBKIT=1 E2E_BASE_URL=http://localhost:3050 npx playwright test e2e/ipad-list-enter.spec.ts --project=ipad-webkit'
```

Keep the image tag in step with `@playwright/test`. The same image runs the
WebView editor's WebKit projects (see packages/editor-web/playwright.config.ts).

### Environment — isolated test database only

The suite never touches production. It uses **only `.env.e2e`** (gitignored;
copy `.env.e2e.example`), and the app server Playwright builds gets a
deny-by-default env: every `.env.local` key is blanked, then `.env.e2e` applied.

```bash
supabase start                                  # local Supabase (Docker), applies supabase/migrations
supabase status                                 # copy API URL / anon / service_role into .env.e2e
docker compose -f e2e/docker-compose.yml up -d  # throwaway Valkey for guest notes (port 6380)
npm run test:e2e
```

Hard guards (each refuses to run):
- `playwright.config.ts` — `.env.e2e` missing, its Supabase URL is production
  (`supabase.justnoted.app` or whatever `.env.local` points at), a mail/billing key
  (`RESEND_API_KEY`, `RESEND`, `MAILERSEND_API`, `STRIPE_SECRET_KEY`)
  is set, or it shares `.env.local`'s Valkey.
- `global-setup.ts` — the RUNNING app's client bundle mentions a production
  Supabase host, or doesn't mention the test one (catches a reused `next start`
  built from `.env.local`).
- `fixtures/admin.ts` — the service-role client re-checks the URL on creation.

Test hooks: the managed server is started with `E2E_TEST_HOOKS=1`
(`playwright.config.ts` only; never set in a deployed env). It enables
test-only server behaviour, currently: `/api/notes/leave-save` accepts and does
NOT save a request carrying the `e2e_drop_leave_save=1` cookie, so a spec can
prove the close path recovers text without the keepalive (`leave-save.spec.ts`).
Against `E2E_BASE_URL` or a reused server started without it, those specs fail
on their "drop hook active" check rather than passing vacuously.

No real email: Resend sends nothing without a key (`src/utils/email/send.ts`), and
the local Supabase delivers auth mail to its Mailpit inbox (http://127.0.0.1:54324).

### Signed-in accounts

`global-setup.ts` creates two accounts per run (`e2e-a-…`/`e2e-b-…@e2e.justnoted.test`):
A has Scribe (`plan_source: 'manual'`) and owns a note shared with B (edit).
`global-teardown.ts` deletes them and everything they own (`E2E_KEEP_SEED=1` keeps
them; the next run purges stale `@e2e.justnoted.test` accounts first). Sessions are
minted per test via admin `generateLink` + `verifyOtp` (the OTP path) and injected as
the `@supabase/ssr` auth cookie — see `fixtures/auth.ts`.

## Conventions

- Specs are `*.spec.ts` in this directory.
- Prefer accessible roles and text; fall back to **stable `data-testid`s** for things
  with no good role (e.g. the Milkdown surface). Add testids to product components as
  you unskip each flow — don't couple specs to CSS classes.
- Known anchors that already exist in the app:
  - `main[aria-label="Note editor"]` / `main[aria-label="Shared note"]`
  - note rows carry `data-note-id="<id>"`
  - account button `button[aria-label="Account"]`, new-note FAB `[aria-label="New note"]`

## Coverage (Ready-for-mobile gate)

Live now:
- [x] app shell loads (`smoke.spec.ts`)
- [x] create / edit / reload a note — local (Redis) (`core-flows.spec.ts`)
- [x] a new note appears in the sidebar immediately (B8/D13)

To fill in (currently `test.fixme` in `core-flows.spec.ts`), verifying selectors
against the running app:
- [ ] create / edit / reload a note — cloud (Supabase)
- [ ] keyboard note switching focuses the editor (E1)
- [ ] rail navigation closes overlays (B6)
- [ ] account switching keeps the "Switching…" screen until loaded + no cross-account write (B7)
- [ ] move a note local ↔ cloud
- [ ] share with edit access + two-context live editing without reload
- [ ] trash / restore and shared-note access gate
- [ ] account data export
- [ ] delete / restore account
- [ ] October features w/o browser tests: recipient pin/hide/sort/tags/drag-reorder,
      unified shared NoteView + split view, chat drawer, tags on notes
