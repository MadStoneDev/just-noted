// Settings › About (docs/mobile/PLAN.md "Versions"; values from app.config.js).
// Pure, so tested.

/** The row in Settings › About: "Version 0.4.2 (build 9)". */
export function versionLine(info: { version?: string | null; build?: number | string | null }): string {
  let s = `Version ${info.version || "?"}`;
  if (info.build !== undefined && info.build !== null && info.build !== "") s += ` (build ${info.build})`;
  return s;
}

/** The Testing menu's build line: "Commit abc1234" (or "Commit unknown"). */
export function commitLine(commit?: string | null): string {
  return `Commit ${commit || "unknown"}`;
}

/** Seven taps on the version (About screen) open the Testing menu. */
export const DEV_MENU_TAPS = 7;

export type AboutLink = {
  key: "privacy" | "terms" | "support" | "licences";
  label: string;
  detail: string;
  /** Path on the website, or null while that page doesn't exist yet. */
  path: string | null;
  /** A screen in the app instead of a web page. */
  route?: "/licences";
};

/** The website's terms page (the About screen and the Scribe screen link it). */
export const TERMS_PATH = "/terms";

// The website pages the About screen opens. null = not published yet (the
// row is shown as "Coming soon" without a link). Update here when they go up.
export const ABOUT_LINKS: AboutLink[] = [
  { key: "privacy", label: "Privacy policy", detail: "What we collect and how it's used", path: "/privacy-policy" },
  { key: "terms", label: "Terms of service", detail: "The rules for using JustNoted", path: TERMS_PATH },
  { key: "support", label: "Support", detail: "Questions, problems or ideas: get in touch", path: "/contact" },
  { key: "licences", label: "Open-source licences", detail: "The open-source software the app is built with", path: null, route: "/licences" },
];

/** The full URL for an About link, or null when its page doesn't exist yet. */
export function aboutLinkUrl(webUrl: string, link: AboutLink): string | null {
  return link.path ? `${webUrl.replace(/\/+$/, "")}${link.path}` : null;
}
