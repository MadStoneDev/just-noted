import fs from "node:fs";
import { hasAdminEnv, purgeTestUser, SEED_FILE, seedingEnabled } from "./fixtures/admin";
import type { SeedState } from "./fixtures/auth";
import { purgeSeededRoadmapItems } from "./fixtures/roadmap";

// Remove this run's test accounts and everything they own (notes, shares,
// subscription, profile, auth user). Set E2E_KEEP_SEED=1 to keep them for
// debugging — the next run's setup purges any stale test accounts anyway.
export default async function globalTeardown() {
  // Roadmap specs delete their own items in afterAll; this catches anything a
  // crashed worker left behind (all workers are done by now). Not kept by
  // E2E_KEEP_SEED: the items are throwaway and would show on the public board.
  if (seedingEnabled()) {
    try {
      await purgeSeededRoadmapItems();
    } catch (e) {
      console.error("[e2e teardown] failed to purge roadmap items:", e);
    }
  }
  if (process.env.E2E_KEEP_SEED === "1" || !hasAdminEnv()) return;
  let state: SeedState;
  try {
    state = JSON.parse(fs.readFileSync(SEED_FILE, "utf8"));
  } catch {
    return;
  }
  for (const acc of state.accounts) {
    try {
      await purgeTestUser(acc.id);
    } catch (e) {
      console.error(`[e2e teardown] failed to purge ${acc.label}:`, e);
    }
  }
  fs.rmSync(SEED_FILE, { force: true });
}
