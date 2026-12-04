// "When I open JustNoted" on the web (Settings › Appearance). The choice lives
// in the account's user_settings (shared with the app); a per-account copy in
// localStorage answers at once when the server is slow. Read once per page
// load: it decides only what opens when the page loads, never later.
import { DEFAULT_ON_OPEN, sanitizeOnOpen, type OnOpen } from "@justnoted/core";
import { getUserSettings } from "@/app/actions/userSettingsActions";

const KEY = "jn_on_open";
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
