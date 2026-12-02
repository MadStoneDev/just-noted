// What to say when an account action that needs the server fails (notebooks).
// Pure, so it's tested.

/** "Creating a notebook needs a connection." / the server's sign-in trouble / the server's own words. */
export function accountActionError(r: { status: number; error?: string }, needsConnection: string): string {
  if (r.status === 0) return needsConnection;
  // A 401 after the phone refreshed its token and tried again: the server
  // can't check sign-ins right now (2026-12-03), not "you're signed out".
  if (r.status === 401) return "JustNoted's server couldn't confirm you're signed in. Your notes are safe on this phone; try again in a moment.";
  if (r.status >= 500) return "JustNoted's server had a problem. Try again in a moment.";
  return r.error || "Something went wrong. Try again.";
}

/** Run an account call; on a 401, refresh the token once and try again. */
export async function withAuthRetry<R extends { ok: boolean; status: number }>(call: () => Promise<R>, refresh: () => Promise<boolean>): Promise<R> {
  const r = await call();
  if (r.ok || r.status !== 401) return r;
  return (await refresh().catch(() => false)) ? call() : r;
}
