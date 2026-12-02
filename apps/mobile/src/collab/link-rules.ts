// The share sheet's link settings (the web's share-note-button.tsx): access
// level, password, expiry, "Hide my name". Pure, so they're tested.
import type { ShareLinkInput, ShareState } from "@justnoted/api-client";

export type LinkPermission = "off" | "view" | "edit";

export const LINK_LEVELS: LinkPermission[] = ["off", "view", "edit"];

export const LINK_LABEL: Record<LinkPermission | "published", string> = {
  off: "Off",
  view: "Can view",
  edit: "Can edit",
  published: "Published",
};

export const LINK_HINT: Record<LinkPermission | "published", string> = {
  off: "No link. Pick an access level to create one.",
  view: "Anyone with the link can read this note.",
  edit: "Signed-in visitors can edit. Anonymous editing isn't supported.",
  published: "Listed on your public page and indexable.",
};

/** What the sheet edits: the server's state, plus what's typed and not yet saved. */
export interface LinkDraft {
  linkPermission: LinkPermission;
  isAnonymous: boolean;
  usePassword: boolean;
  /** Typed, not yet saved. Blank with a password already set: keep it. */
  password: string;
  useExpiry: boolean;
  /** YYYY-MM-DD (the web's date field), or "". */
  expiryDate: string;
}

/** The sheet's starting point from the server's state (the web's loadShareInfo). */
export function linkDraftFrom(info: Pick<ShareState, "linkPermission" | "isAnonymous" | "hasPassword" | "expiresAt">): LinkDraft {
  const perm = info.linkPermission === "published" ? "view" : info.linkPermission;
  return {
    linkPermission: perm,
    isAnonymous: !!info.isAnonymous,
    usePassword: !!info.hasPassword,
    password: "",
    useExpiry: !!info.expiresAt,
    expiryDate: info.expiresAt ? String(info.expiresAt).split("T")[0] : "",
  };
}

/** "Hide my name" can't apply to a Can edit link: edits stay attributable. */
export function hideNameDisabled(perm: LinkPermission): boolean {
  return perm === "edit";
}

/**
 * The save the web makes for these settings. The password is only sent when
 * it changes: off removes it (null), something typed sets it; on with nothing
 * typed keeps the current one (no field). The expiry date is the start of
 * that day, UTC, as the web's date field gives.
 */
export function linkSaveInput(d: LinkDraft): ShareLinkInput {
  const out: ShareLinkInput = {
    linkPermission: d.linkPermission,
    isAnonymous: hideNameDisabled(d.linkPermission) ? false : d.isAnonymous,
    expiresAt: d.useExpiry && d.expiryDate ? new Date(d.expiryDate).toISOString() : null,
  };
  if (!d.usePassword) out.password = null;
  else if (d.password) out.password = d.password;
  return out;
}

/** A Date at local noon on that day → YYYY-MM-DD (the date picker's answer). */
export function dateKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** YYYY-MM-DD → a Date for the picker (local midday, so it never shows the day before). */
export function pickerDate(key: string, now: Date = new Date()): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, 12);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
}

/** "Expires 31 Jan 2027" / "Expired" for the summary line. */
export function expiryLabel(key: string, now: Date = new Date()): string {
  if (!key) return "Pick a date";
  const d = pickerDate(key);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const text = `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  return new Date(key).getTime() <= now.getTime() ? `${text} (expired)` : text;
}

/** "1 view" / "12 views" (the web sheet's subtitle). */
export function viewsLabel(n: number | undefined): string {
  const v = n ?? 0;
  return `${v} view${v === 1 ? "" : "s"}`;
}
