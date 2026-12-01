// Who is signed in on this phone: up to MAX_ACCOUNTS accounts, one active
// (lib/accounts.ts), each with its own Supabase client and session
// (lib/supabase.ts). The safe flows on top (flush the editor, drain the
// outbox, "Sign out anyway") are in sync/session-flow.ts, driven by the
// notes provider; this file only changes who is signed in.
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { canSwitchOffline, OFFLINE_SWITCH_MESSAGE, sessionExpiresAt, type AccountsState } from "./accounts";
import {
  accountClient,
  accounts as registry,
  adoptSession,
  dropSession,
  migrateLegacySession,
  setActiveClient,
  storedSession,
} from "./supabase";

export interface AuthState {
  /** False until the account list has been read at launch. */
  ready: boolean;
  /**
   * The account in use: its notes, outbox and place are open. Set even when
   * its session can't be read right now (offline with an expired access
   * token): its notes still open, and its edits queue until it can sync.
   */
  activeId: string | null;
  activeEmail: string | null;
  /** The active account's session (null offline with an expired token, until it refreshes). */
  session: Session | null | undefined;
  /** The active account's Supabase client. */
  client: SupabaseClient | null;
  accounts: AccountsState;
  /** A sign-in finished (sign-in screen): add the account and make it active. */
  addSession: (session: Session) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Make another account on this phone active. Offline, only while its access
   * token is still valid (Q5). Callers flush and drain first (session-flow).
   */
  switchTo: (id: string, online: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * End an account's session on this phone. Its notes stay parked on the
   * phone (its own file) until it signs in again. Callers check for unsynced
   * edits first (session-flow).
   */
  endSession: (id: string) => Promise<void>;
  /** Discard a signed-out account's parked notes from the list (the caller deletes its file's contents). */
  forgetParked: (id: string) => void;
  /** Back-compat: sign the active account out (no checks). */
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AccountsState | null>(null);
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  // Launch: move a pre-multi-account session over, then read the list.
  useEffect(() => {
    let alive = true;
    void migrateLegacySession()
      .catch(() => {})
      .finally(() => alive && setState(registry.state()));
    return () => {
      alive = false;
    };
  }, []);

  const activeId = state?.activeId ?? null;
  const client = useMemo(() => (activeId ? accountClient(activeId) : null), [activeId]);

  // The active account's session, and its involuntary end (refresh token
  // revoked or expired): the account is parked, nothing is cleared.
  useEffect(() => {
    if (state === null) return;
    setActiveClient(activeId);
    if (!client || !activeId) {
      setSession(null);
      return;
    }
    let alive = true;
    setSession(undefined);
    client.auth
      .getSession()
      .then(({ data }) => alive && setSession(data.session))
      .catch(() => alive && setSession(null));
    const { data } = client.auth.onAuthStateChange((event, s) => {
      if (!alive) return;
      // Only a real end of the session parks the account. A null session at
      // launch can just mean offline with an expired access token.
      if (event === "SIGNED_OUT") {
        setState(registry.signedOut(activeId));
        return;
      }
      if (s) setSession(s);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
    // state === null only gates the first read
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, activeId, state === null]);

  const addSession = useCallback(async (s: Session) => {
    const res = registry.add(s.user.id, s.user.email ?? "");
    if (!res.ok) return res;
    await adoptSession(s);
    setState(registry.state());
    return { ok: true as const };
  }, []);

  const switchTo = useCallback(async (id: string, online: boolean) => {
    if (!registry.get(id)) return { ok: false as const, error: "That account isn't on this phone." };
    if (!online && !canSwitchOffline(sessionExpiresAt(await storedSession(id)), Date.now())) {
      return { ok: false as const, error: OFFLINE_SWITCH_MESSAGE };
    }
    registry.setActive(id);
    setState(registry.state());
    return { ok: true as const };
  }, []);

  const endSession = useCallback(async (id: string) => {
    const c = accountClient(id);
    // Ends the session at the server when it can; "local" scope never signs
    // out other devices. Offline it can't reach the server: the session is
    // dropped on this phone anyway.
    await Promise.race([c.auth.signOut({ scope: "local" }).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    await dropSession(id).catch(() => {});
    setState(registry.signedOut(id));
  }, []);

  const forgetParked = useCallback((id: string) => {
    registry.forgetParked(id);
    setState(registry.state());
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      ready: state !== null,
      activeId,
      activeEmail: state?.accounts.find((a) => a.id === activeId)?.email ?? null,
      session: state === null ? undefined : session,
      client,
      accounts: state ?? { accounts: [], activeId: null, parked: [] },
      addSession,
      switchTo,
      endSession,
      forgetParked,
      signOut: async () => {
        if (activeId) await endSession(activeId);
      },
    }),
    [state, session, client, activeId, addSession, switchTo, endSession, forgetParked],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
