// Settings › About's version line: "Version 0.4.0 (build 7) · commit abc1234"
// (docs/mobile/PLAN.md "Versions"; values from app.config.js). Pure, so tested.
export function versionLine(info: { version?: string | null; build?: number | string | null; commit?: string | null }): string {
  let s = `Version ${info.version || "?"}`;
  if (info.build !== undefined && info.build !== null && info.build !== "") s += ` (build ${info.build})`;
  if (info.commit) s += ` · commit ${info.commit}`;
  return s;
}
