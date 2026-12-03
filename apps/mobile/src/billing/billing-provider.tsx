// The signed-in account's plan as the billing screens show it (GET
// /api/v1/billing/status: the paywall guard), cached per account so the Plan
// screen has something offline, and RevenueCat pointed at the visible account.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import type { BillingStatus } from "@justnoted/api-client";
import { useAuth } from "@/lib/auth";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import { identify, storeAvailable } from "./purchases";

export const BILLING_STATUS_KEY = "billing:status";
const platform = Platform.OS === "ios" ? "ios" : "android";

interface BillingCtx {
  status: BillingStatus | null;
  /** The last status request failed (offline, or a server without /billing). */
  failed: boolean;
  /** The store SDK is usable in this build (a key, not Expo Go). */
  storeReady: boolean;
  /** Re-read the status from the server. */
  refresh: () => Promise<BillingStatus | null>;
  /** After a purchase or restore: the server re-reads the stores. */
  sync: () => Promise<{ ok: true; status: BillingStatus } | { ok: false; error: string }>;
  /** Show "Get Scribe" calls to action (in-app purchase on, this account may buy). */
  canUpsell: boolean;
}

const Ctx = createContext<BillingCtx | null>(null);

export function BillingProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const notes = useNotes();
  const accountId = auth.activeId;
  const cached = (): BillingStatus | null => {
    const raw = accountId ? notes.getSpaceMeta(accountId, BILLING_STATUS_KEY) : null;
    try {
      return raw ? (JSON.parse(raw) as BillingStatus) : null;
    } catch {
      return null;
    }
  };
  const [status, setStatus] = useState<BillingStatus | null>(cached);
  const [failed, setFailed] = useState(false);
  const storeReady = storeAvailable();

  const keep = useCallback(
    (s: BillingStatus) => {
      if (!accountId) return;
      const { ok: _ok, status: _st, ...rest } = s as BillingStatus & { ok?: boolean; status?: number };
      notes.setSpaceMeta(accountId, BILLING_STATUS_KEY, JSON.stringify(rest));
      setStatus(rest as BillingStatus);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accountId],
  );

  const refresh = useCallback(async () => {
    if (!accountId) return null;
    const r = await accountApi(accountId).billing.status(platform);
    setFailed(!r.ok);
    if (!r.ok) return null;
    keep(r);
    return r as BillingStatus;
  }, [accountId, keep]);

  const sync = useCallback(async () => {
    if (!accountId) return { ok: false as const, error: "Sign in first." };
    const r = await accountApi(accountId).billing.sync(platform);
    if (!r.ok) return { ok: false as const, error: r.error || "Couldn't reach JustNoted." };
    keep(r);
    void notes.refreshPlan();
    return { ok: true as const, status: r as BillingStatus };
  }, [accountId, keep, notes]);

  // Account switch: show that account's cached status, point RevenueCat at it.
  useEffect(() => {
    setStatus(cached());
    setFailed(false);
    void identify(accountId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  useEffect(() => {
    if (accountId && notes.online) void refresh();
  }, [accountId, notes.online, refresh]);

  const value = useMemo<BillingCtx>(
    () => ({ status, failed, storeReady, refresh, sync, canUpsell: !!accountId && !!status?.canPurchase && storeReady }),
    [status, failed, storeReady, refresh, sync, accountId],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBilling(): BillingCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useBilling outside BillingProvider");
  return c;
}
