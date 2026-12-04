# Deploy guard: production never silently misses a web deploy

## What went wrong

Coolify deploys `main`. With watch paths set to skip `apps/mobile/**`, a push
whose web changes sat under an app-only last commit was skipped. Coolify only
sees the files listed in GitHub's push payload (and, on recent versions with a
GitHub App source, GitHub's compare API). Older Coolify versions, the manual
webhook source, and merge commits, which list files only against their first
parent, can all hide the web files. Coolify then answers "Changed files do not
match watch paths. Ignoring deployment."

## Two layers

1. **Coolify watch paths**, one pattern per line (the last matching pattern
   wins, `!` excludes):

   ```
   **
   !apps/mobile/**
   ```

   Or clear the field to deploy every push. That is the safest choice: an
   app-only push then costs one wasted build, nothing more.

2. **The GitHub Action** (`.github/workflows/deploy-guard.yml`). It doesn't
   depend on Coolify's logic. On every push to `main` it diffs the whole push
   (`before..after`, every commit) and checks for web files
   (`scripts/ci/web-changed.mjs`). If there are any, it waits for production's
   build id (`/api/version`) to change. If the id hasn't changed after
   25 minutes, the Action:
   - calls Coolify's deploy API, and
   - fails the run, so GitHub emails you.

   It needs three repository secrets: `COOLIFY_URL`, `COOLIFY_API_TOKEN`
   (Coolify › Keys & Tokens, with deploy permission) and `COOLIFY_APP_UUID`.
   Without them it still detects a missed deploy and fails the run, but you
   have to deploy by hand.

Run it by hand from GitHub › Actions › Deploy guard › Run workflow.
