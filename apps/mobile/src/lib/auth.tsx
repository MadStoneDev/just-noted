import type { Session } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase } from "./supabase";

interface AuthState {
  /** undefined while the stored session is still being read. */
  session: Session | null | undefined;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({ session: undefined, signOut: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    supabase.auth
      .getSession()
      .then(({ data }) => alive && setSession(data.session))
      .catch(() => alive && setSession(null));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    // The app launches in the foreground, so start refreshing now; the
    // AppState listener in supabase.ts takes over from here.
    supabase.auth.startAutoRefresh();
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // Simple sign-out for milestone (a): this device only (other devices stay
  // signed in, as on the web). "local" scope clears the stored session even
  // offline. The safe drain-first flow comes with the outbox in (b).
  const signOut = async () => {
    await supabase.auth.signOut({ scope: "local" });
  };

  return <AuthContext.Provider value={{ session, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}
