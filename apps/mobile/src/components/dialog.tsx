// JustNoted-styled dialogs in place of the system Alert (rules: dialog-model.ts).
//   showAlert(title, message?, buttons?)  — the same shape as Alert.alert
//   confirm({ title, message, confirmLabel, destructive }) → Promise<boolean>
// <DialogHost/> (mounted once in the root layout) draws them: a centred card
// over a dimmed screen, the web's ConfirmModal look in light and dark. A tap
// outside or the Back button does what Cancel does (and nothing when there is
// no Cancel).
import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme, type Theme } from "@/theme";
import { dialogLayout, normaliseButtons, type DialogButton, type DialogSpec } from "./dialog-model";

export type { DialogButton };

let seq = 0;
let queue: DialogSpec[] = [];
const listeners = new Set<(q: DialogSpec[]) => void>();
const emit = () => listeners.forEach((l) => l(queue));

export function showAlert(title: string, message?: string, buttons?: DialogButton[]): void {
  queue = [...queue, { id: ++seq, title, message, buttons: normaliseButtons(buttons) }];
  emit();
}

export function confirm(opts: { title: string; message?: string; confirmLabel: string; cancelLabel?: string; destructive?: boolean }): Promise<boolean> {
  return new Promise((resolve) =>
    showAlert(opts.title, opts.message, [
      { text: opts.cancelLabel ?? "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: opts.confirmLabel, style: opts.destructive ? "destructive" : "default", onPress: () => resolve(true) },
    ]),
  );
}

function close(id: number, button: DialogButton | null) {
  queue = queue.filter((d) => d.id !== id);
  emit();
  // After the dialog has gone: an onPress that opens the next dialog or a screen sees a clean slate.
  if (button?.onPress) setTimeout(button.onPress, 0);
}

export function DialogHost() {
  const theme = useTheme();
  const s = styles(theme);
  const [q, setQ] = useState<DialogSpec[]>(queue);
  useEffect(() => {
    listeners.add(setQ);
    return () => {
      listeners.delete(setQ);
    };
  }, []);
  const d = q[0];
  const layout = d ? dialogLayout(d.buttons) : null;

  return (
    <Modal visible={!!d} transparent animationType="fade" statusBarTranslucent onRequestClose={() => {
      if (d && layout?.dismiss) close(d.id, layout.dismiss);
    }}>
      <View style={s.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => {
            if (d && layout?.dismiss) close(d.id, layout.dismiss);
          }} accessibilityLabel="Close" />
        {d && layout ? (
          <View style={s.card} accessibilityViewIsModal accessibilityRole="alert">
            <Text style={s.title}>{d.title}</Text>
            {d.message ? <Text style={s.message}>{d.message}</Text> : null}
            <View style={[s.actions, layout.stacked && s.actionsStacked]}>
              {layout.buttons.map((b, i) => {
                const filled = b.kind === "primary" || b.kind === "destructive";
                return (
                  <Pressable
                    key={`${b.text}-${i}`}
                    onPress={() => close(d.id, b)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      s.btn,
                      layout.stacked && s.btnStacked,
                      filled ? (b.kind === "destructive" ? s.btnDanger : s.btnPrimary) : s.btnOutline,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Text style={[s.btnText, filled ? s.btnTextFilled : s.btnTextOutline]}>{b.text}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = ({ colors, space, radius, type }: Theme) =>
  StyleSheet.create({
    scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: space.xl },
    card: {
      backgroundColor: colors.raised,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      padding: space.xl,
      gap: space.md,
      shadowColor: "#000",
      shadowOpacity: 0.25,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 12,
    },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    message: { color: colors.ink2, fontSize: type.body - 1, lineHeight: 22 },
    actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.md, marginTop: space.sm },
    actionsStacked: { flexDirection: "column", alignItems: "stretch" },
    btn: { paddingHorizontal: space.lg, paddingVertical: space.sm + 2, borderRadius: radius.md, alignItems: "center", minWidth: 88 },
    btnStacked: { paddingVertical: space.md },
    btnPrimary: { backgroundColor: colors.accentFill },
    btnDanger: { backgroundColor: colors.dangerStrong },
    btnOutline: { borderWidth: 1, borderColor: colors.borderControl },
    btnText: { fontSize: type.body - 1, fontWeight: "600" },
    btnTextFilled: { color: colors.accentOnFill },
    btnTextOutline: { color: colors.ink2 },
  });
