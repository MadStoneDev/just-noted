// The RevenueCat SDK, behind a few calls the screens use (milestone f).
//
// Identity (PLAN.md §5): the RevenueCat app user id is the Supabase user id.
// The SDK is configured anonymous; logIn(userId) runs on every account switch
// and again right before a purchase or restore, so a purchase always belongs
// to the visible account; logOut on sign-out. Guests never reach a purchase.
import { Linking, NativeModules, Platform } from "react-native";
import Purchases, { PACKAGE_TYPE, type PurchasesPackage } from "react-native-purchases";
import { env } from "@/lib/env";
import { purchaseErrorMessage, type ManageTarget } from "./billing-rules";

const apiKey = Platform.OS === "ios" ? env.revenueCatIosKey : Platform.OS === "android" ? env.revenueCatAndroidKey : "";
let configured = false;
let currentUser: string | null = null;

/** Whether this build can talk to the store: a RevenueCat key and the native module (not Expo Go). */
export function storeAvailable(): boolean {
  return !!apiKey && !!NativeModules.RNPurchases;
}

function ensureConfigured(): boolean {
  if (configured) return true;
  if (!storeAvailable()) return false;
  try {
    Purchases.configure({ apiKey });
    configured = true;
  } catch (e) {
    console.warn("[purchases] configure failed:", e);
  }
  return configured;
}

/** Point RevenueCat at this account (or anonymous after sign-out). */
export async function identify(userId: string | null): Promise<void> {
  if (!ensureConfigured() || userId === currentUser) return;
  try {
    if (userId) await Purchases.logIn(userId);
    else await Purchases.logOut();
    currentUser = userId;
  } catch (e) {
    // logOut of an already-anonymous user throws; nothing to do.
    if (!userId) currentUser = null;
    else console.warn("[purchases] logIn failed:", e);
  }
}

export interface StoreOption {
  interval: "month" | "year";
  priceString: string;
  price: number;
  pkg: PurchasesPackage;
}

/** The default offering's monthly and yearly packages, with the store's own prices. */
export async function loadOptions(): Promise<StoreOption[]> {
  if (!ensureConfigured()) return [];
  const offerings = await Purchases.getOfferings();
  const current = offerings.current;
  if (!current) return [];
  const out: StoreOption[] = [];
  const add = (interval: "month" | "year", pkg: PurchasesPackage | null | undefined) => {
    if (pkg) out.push({ interval, priceString: pkg.product.priceString, price: pkg.product.price, pkg });
  };
  add("month", current.monthly ?? current.availablePackages.find((p) => p.packageType === PACKAGE_TYPE.MONTHLY));
  add("year", current.annual ?? current.availablePackages.find((p) => p.packageType === PACKAGE_TYPE.ANNUAL));
  return out;
}

export type StoreResult = { ok: true } | { ok: false; cancelled: boolean; message: string | null };

function failure(e: unknown): StoreResult {
  const err = e as { code?: string; userCancelled?: boolean | null; message?: string };
  const message = purchaseErrorMessage(err?.code ?? null, err?.userCancelled);
  if (message && err?.code !== "1") console.warn("[purchases]", err?.code, err?.message);
  return { ok: false, cancelled: message === null, message };
}

/** Buy a package as `userId`. The server is told afterwards (POST /billing/sync). */
export async function buy(userId: string, option: StoreOption): Promise<StoreResult> {
  if (!ensureConfigured()) return { ok: false, cancelled: false, message: purchaseErrorMessage("23") };
  try {
    await identify(userId);
    await Purchases.purchasePackage(option.pkg);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/** Restore purchases (Apple requires the button) for `userId`. */
export async function restore(userId: string): Promise<StoreResult> {
  if (!ensureConfigured()) return { ok: false, cancelled: false, message: purchaseErrorMessage("23") };
  try {
    await identify(userId);
    await Purchases.restorePurchases();
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/** Open the store's own subscription page. */
export async function openManage(target: ManageTarget): Promise<void> {
  if (target.kind === "none") return;
  if (target.kind === "app_store" && ensureConfigured()) {
    try {
      await Purchases.showManageSubscriptions();
      return;
    } catch {
      /* fall back to the link */
    }
  }
  await Linking.openURL(target.url).catch(() => {});
}
