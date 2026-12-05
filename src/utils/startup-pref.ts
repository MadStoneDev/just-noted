// "When I open JustNoted" on the web (Settings › Appearance). The choice lives
// in the account's user_settings (shared with the app); a per-account copy in
// localStorage answers at once when the server is slow. Read once per page
// load: it decides only what opens when the page loads, never later.
import { DEFAULT_ON_OPEN, sanitizeOnOpen, type OnOpen } from "@justnoted/core";
import { getUserSettings, updateStartupPref } from "@/app/actions/userSettingsActions";

const KEY = "jn_on_open";
// A choice made here whose save hasn't been confirmed (the page was left, or
// reloaded, while it was on its way): it wins over the server's older value
// at the next load, which sends it again.
const PENDING_KEY = "jn_on_open_pending";

function readMap(key: string): Record<string, unknown> {
  try {
    const all = JSON.parse(localStorage.getItem(key) || "{}");
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

export function readPendingOnOpen(account: string): OnOpen | null {
  const v = readMap(PENDING_KEY)[account];
  return v === "last" || v === "fresh" ? v : null;
}

/** Mark (a value) or clear (null) this account's unconfirmed choice. */
export function setPendingOnOpen(account: string, v: OnOpen | null): void {
  try {
    const all = readMap(PENDING_KEY);
    if (v) all[account] = v;
    else delete all[account];
    localStorage.setItem(PENDING_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable */
  }
}
const SERVER_WAIT_MS = 1500;

function readMirror(account: string): OnOpen | null {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || "{}");
    const v = all?.[account];
    return v === "last" || v === "fresh" ? v : null;
  } catch {
    return null;
  }
}

export function writeOnOpenMirror(account: string, v: OnOpen): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || "{}");
    localStorage.setItem(KEY, JSON.stringify({ ...(all && typeof all === "object" ? all : {}), [account]: v }));
  } catch {
    /* storage unavailable */
  }
}

const boot = new Map<string, Promise<OnOpen>>();

/**
 * The account's choice for this page load: the server's (waiting up to 1.5 s),
 * else the last one seen on this device, else "Reopen my last note". Guests
 * have no account setting: they always reopen.
 */
export function bootOnOpen(account: string): Promise<OnOpen> {
  if (account === "guest") return Promise.resolve(DEFAULT_ON_OPEN);
  let p = boot.get(account);
  const pending = p ? null : readPendingOnOpen(account);
  if (!p && pending) {
    // Chosen here and not confirmed yet: it's the newest choice. Send it again.
    writeOnOpenMirror(account, pending);
    void updateStartupPref(pending)
      .then((r) => {
        if (r.success && readPendingOnOpen(account) === pending) setPendingOnOpen(account, null);
      })
      .catch(() => {});
    p = Promise.resolve(pending);
    boot.set(account, p);
  }
  if (!p) {
    const fallback = () => readMirror(account) ?? DEFAULT_ON_OPEN;
    p = Promise.race([
      getUserSettings().then((s) => {
        const v = sanitizeOnOpen(s);
        writeOnOpenMirror(account, v);
        return v;
      }),
      new Promise<OnOpen>((resolve) => setTimeout(() => resolve(fallback()), SERVER_WAIT_MS)),
    ]).catch(fallback);
    boot.set(account, p);
  }
  return p;
}

/** Test hook. */
export function __resetStartupPref(): void {
  boot.clear();
}
