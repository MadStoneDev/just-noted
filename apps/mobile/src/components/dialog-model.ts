// The app's dialogs (no system Alert anywhere): the same call shape as React
// Native's Alert.alert, so every call site reads the same, rendered by
// <DialogHost/> in JustNoted's style (the web's ConfirmModal: title, message,
// Cancel outlined, the action filled; destructive in the danger colour).
// Pure model, tested; the host is dialog.tsx.

export interface DialogButton {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
}

export interface DialogSpec {
  id: number;
  title: string;
  message?: string;
  buttons: DialogButton[];
}

export interface DialogLayout {
  /** Side by side (two short buttons) or stacked (three or more, or long labels). */
  stacked: boolean;
  /** In display order. */
  buttons: (DialogButton & { kind: "cancel" | "primary" | "destructive" | "secondary" })[];
  /** What a tap outside / the Back button does: the cancel button, else close. */
  dismiss: DialogButton | null;
}

/** No buttons → a single OK, as Alert.alert does. */
export function normaliseButtons(buttons?: DialogButton[]): DialogButton[] {
  return buttons && buttons.length ? buttons : [{ text: "OK" }];
}

export function dialogLayout(buttons: DialogButton[]): DialogLayout {
  const all = normaliseButtons(buttons);
  const cancel = all.find((b) => b.style === "cancel") ?? null;
  const rest = all.filter((b) => b !== cancel);
  // The last non-cancel button is the main action (Alert's convention); others are secondary.
  const kinded = rest.map((b, i) => ({
    ...b,
    kind: (b.style === "destructive" ? "destructive" : i === rest.length - 1 ? "primary" : "secondary") as "primary" | "destructive" | "secondary",
  }));
  const stacked = all.length > 2 || all.some((b) => b.text.length > 14);
  const ordered = stacked
    ? [...kinded.slice().reverse(), ...(cancel ? [{ ...cancel, kind: "cancel" as const }] : [])]
    : [...(cancel ? [{ ...cancel, kind: "cancel" as const }] : []), ...kinded];
  // A lone OK-style button: tapping outside does the same as it (close).
  const dismiss = cancel ?? (all.length === 1 ? all[0] : null);
  return { stacked, buttons: ordered, dismiss };
}
