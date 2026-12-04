// "When I open JustNoted" (Settings › Appearance on the web and the app):
// reopen the last note (the default) or start fresh with nothing open. Saved
// per account in user_settings.settings.startup, so it applies on every device.
// Pure, so tested.

export type OnOpen = "last" | "fresh";

export const DEFAULT_ON_OPEN: OnOpen = "last";

export const ON_OPEN_OPTIONS: { value: OnOpen; label: string; detail: string }[] = [
  { value: "last", label: "Reopen my last note", detail: "Pick up where you left off." },
  { value: "fresh", label: "Start fresh", detail: "No note open: choose one from your notes, or start a new one." },
];

export const ON_OPEN_TITLE = "When I open JustNoted";

/** The stored value, or the default for anything missing or unknown. */
export function sanitizeOnOpen(settings: unknown): OnOpen {
  const s = (settings ?? {}) as { startup?: { onOpen?: unknown } };
  const v = s.startup?.onOpen;
  return v === "fresh" || v === "last" ? v : DEFAULT_ON_OPEN;
}

/** The settings JSON with the new choice merged in (everything else kept). */
export function withOnOpen(settings: unknown, onOpen: OnOpen): Record<string, unknown> {
  const s = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  const startup = s.startup && typeof s.startup === "object" ? (s.startup as Record<string, unknown>) : {};
  return { ...s, startup: { ...startup, onOpen } };
}
