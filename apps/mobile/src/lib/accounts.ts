// The accounts signed in on this phone (up to MAX_ACCOUNTS, as on the web),
// which one is active, and the accounts that signed out with notes still
// parked here. PLAN.md §4 "Account switching".
//
// Each account has its own SQLite file (acct-<id>.db) holding its notes, its
// outbox and its last place, and its own Supabase session (lib/supabase.ts).
// Nothing here ever moves data between accounts:
//   - switching only changes which account is active; the other accounts'
//     files stay as they are, their queued edits waiting in their own outbox
//   - signing out (chosen, or the session ending on its own) moves the account
//     to `parked`: its file stays on the phone, unopened, until that account
//     signs in again, and then its outbox sends what was waiting
//   - a parked account's notes are only ever removed by an explicit "Discard"
//
// Pure apart from the injected key/value store, so it's tested.

export const MAX_ACCOUNTS = 5;

export interface DeviceAccount {
  id: string;
  email: string;
  addedAt: number;
}

export interface ParkedAccount {
  id: string;
  email: string;
  /** When it signed out. */
  since: number;
}

export interface AccountsState {
  accounts: DeviceAccount[];
  activeId: string | null;
  parked: ParkedAccount[];
}

export interface SyncKv {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

const EMPTY: AccountsState = { accounts: [], activeId: null, parked: [] };

export const ACCOUNTS_FULL_MESSAGE = `You can have up to ${MAX_ACCOUNTS} accounts on this phone. Sign one out to add another.`;

export class AccountRegistry {
  constructor(
    private readonly kv: SyncKv,
    private readonly key = "jn.accounts",
    private readonly now: () => number = Date.now,
  ) {}

  state(): AccountsState {
    try {
      const raw = this.kv.get(this.key);
      if (!raw) return EMPTY;
      const s = JSON.parse(raw) as Partial<AccountsState>;
      const accounts = Array.isArray(s.accounts) ? s.accounts.filter((a) => a && typeof a.id === "string") : [];
      const parked = Array.isArray(s.parked) ? s.parked.filter((a) => a && typeof a.id === "string") : [];
      const activeId = accounts.some((a) => a.id === s.activeId) ? (s.activeId as string) : (accounts[0]?.id ?? null);
      return { accounts, activeId, parked };
    } catch {
      return EMPTY;
    }
  }

  private save(s: AccountsState): AccountsState {
    this.kv.set(this.key, JSON.stringify(s));
    return s;
  }

  get(id: string): DeviceAccount | null {
    return this.state().accounts.find((a) => a.id === id) ?? null;
  }

  /**
   * A sign-in finished: add the account (or refresh its email) and make it
   * active. An account that had signed out comes back with its parked notes.
   * Refused when the phone already has MAX_ACCOUNTS other accounts.
   */
  add(id: string, email: string): { ok: true } | { ok: false; error: string } {
    const s = this.state();
    const existing = s.accounts.find((a) => a.id === id);
    if (!existing && s.accounts.length >= MAX_ACCOUNTS) return { ok: false, error: ACCOUNTS_FULL_MESSAGE };
    const accounts = existing
      ? s.accounts.map((a) => (a.id === id ? { ...a, email } : a))
      : [...s.accounts, { id, email, addedAt: this.now() }];
    this.save({ accounts, activeId: id, parked: s.parked.filter((p) => p.id !== id) });
    return { ok: true };
  }

  /** May another account be added? */
  canAdd(): boolean {
    return this.state().accounts.length < MAX_ACCOUNTS;
  }

  setActive(id: string): boolean {
    const s = this.state();
    if (!s.accounts.some((a) => a.id === id)) return false;
    this.save({ ...s, activeId: id });
    return true;
  }

  /**
   * The account signed out (chosen, or its session ended). It leaves the
   * account list; its notes stay parked on the phone. If it was active, the
   * next account on the phone (if any) becomes active.
   */
  signedOut(id: string): AccountsState {
    const s = this.state();
    const acc = s.accounts.find((a) => a.id === id);
    if (!acc) return s;
    const accounts = s.accounts.filter((a) => a.id !== id);
    const parked = [...s.parked.filter((p) => p.id !== id), { id, email: acc.email, since: this.now() }];
    const activeId = s.activeId === id ? (accounts[0]?.id ?? null) : s.activeId;
    return this.save({ accounts, activeId, parked });
  }

  /** The user chose to discard a signed-out account's parked notes. */
  forgetParked(id: string): void {
    const s = this.state();
    this.save({ ...s, parked: s.parked.filter((p) => p.id !== id) });
  }
}

/** The access token's expiry (seconds), from a stored Supabase session's JSON. */
export function sessionExpiresAt(raw: string | null): number | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as { expires_at?: unknown };
    return typeof s.expires_at === "number" ? s.expires_at : null;
  } catch {
    return null;
  }
}

/**
 * Q5 (decided): switching accounts offline is allowed while the target's
 * access token is still valid; one that would need a refresh needs a
 * connection, as on the web.
 */
export function canSwitchOffline(expiresAt: number | null, nowMs: number, marginMs = 60_000): boolean {
  return expiresAt !== null && expiresAt * 1000 > nowMs + marginMs;
}

export const OFFLINE_SWITCH_MESSAGE = "You're offline, and that account needs a connection to sign back in. Try again when you're online.";
