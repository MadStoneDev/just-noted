# JustNoted code audit

16 December 2026 · Commit `f0749b1` · Branch `prelaunch/playwright-and-b7`

**Verdict — hold the mobile release until account notes can reliably be recovered from Trash.** The shared code and automated tests provide a sound base for a targeted fix. The review found no reason for a rewrite.

## Project overview

JustNoted is a Markdown notes app with notebooks, offline editing, live collaboration, version history and paid plans. The Next.js web app also serves the API. Supabase supports account notes and Redis supports web guest notes. The Expo mobile app stores notes locally in SQLite. The browser uses IndexedDB for queued writes.

The strongest architectural choice is sharing note and conflict rules in `packages/core`. The mobile client also uses `packages/api-client` and a WebView editor built from `packages/editor-web`. Storage and recovery still differ between clients, so each needs tests for what the user gets back after a failed or delayed sync.

## Findings in priority order

### 1. High — moving an account note to Trash can lose offline work on mobile

The [confirmation](../apps/mobile/src/components/note-menu.tsx#L98) promises recovery. The [mobile store](../apps/mobile/src/sync/space-store.ts#L447) applies a [shared rule](../packages/core/src/outbox-rules.ts#L104) that removes every earlier queued operation for that note, including its creation or latest edit. The [Trash screen gets its list from the server](../apps/mobile/src/sync/engine.ts#L245), which never received that work.

I reproduced both cases in a temporary Vitest test using the real mobile sync engine, in-memory SQLite and the project's fake server. I disconnected the simulated phone, edited an existing account note, created another, moved both to Trash and reconnected.

| Case | Observed after sync |
| --- | --- |
| Existing note | Restore returned the old server text. The offline edit was gone. |
| Newly created note | No local row or server Trash entry remained. |

The engine reported `synced`. The [existing offline test](../apps/mobile/src/sync/offline-sequence.test.ts#L43) edits and deletes different notes, so it misses this sequence.

**Release criterion** — preserve the latest recoverable snapshot across restart and reconnect. Add both cases to the mobile suite and verify single and bulk deletion on a device. Check the web Undo and Trash paths separately before changing the shared rule. The reproduction covers mobile only.

### 2. Medium — the default test command omits 515 workspace tests

[Root Vitest configuration](../vitest.config.ts) covers web and scripts. A green `npm test` misses mobile, core, API client and editor tests. No GitHub Actions workflow was present in this checkout. External release checks were outside scope.

Use `npm test --workspaces --include-workspace-root` as the documented release command alongside lint and type checks. Keep a separate seeded Playwright run for sync and collaboration, and check for skipped scenarios.

### 3. Lower priority — maintenance and onboarding

The web [active editor](../src/components/active-note-editor.tsx) spans 2,470 lines and the [offline queue](../src/utils/offline-queue.ts) spans 1,279. When changing save behaviour, capture it in tests first and isolate persistence decisions from UI events. The [README](../README.md#L15) also points developers to port 3000 while [the dev script](../package.json#L10) starts on 3050. Update the setup guide with the workspace commands and link to the [E2E instructions](../e2e/README.md).

## Verification and limits

All 1,646 existing tests passed across runs on Node 22.22.2. One dry-run test initially hit a sandbox subprocess restriction and passed on a separate rerun. ESLint and TypeScript checks passed for the web app, mobile, E2E and all three packages. The additional temporary recovery test failed both assertions as described above and was removed after the audit.

This was a targeted source and reliability review. It did not include a production build, browser or device runs, live database checks, payment integration tests or a security assessment. No application code changed.
