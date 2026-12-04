// The web's AccountDeletionGate in the app: when the signed-in account is
// scheduled for deletion (here or on the website), it covers the app with
// Restore or Sign out, so its notes aren't used during the grace window.
// Checked when an account becomes active and each time the app comes back.
import { useCallback, useEffect, useState } from "react";
import { AppState, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { showAlert } from "@/components/dialog";
import { useAuth } from "@/lib/auth";
import { purgeDateText } from "@/lib/account-deletion";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export function DeletionGate() {
  const auth = useAuth();
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const id = auth.activeId;
  const [pending, setPending] = useState<{ id: string; purgeAt: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(() => {
    if (!id) return;
    void accountApi(id)
      .me.deletion.get()
      .then((r) => {
        if (r.ok) setPending(r.pending ? { id, purgeAt: r.purgeAt } : null);
      })
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    setPending(null);
    check();
    const sub = AppState.addEventListener("change", (st) => st === "active" && check());
    return () => sub.remove();
  }, [check]);

  if (!pending || pending.id !== id) return null;
  const when = purgeDateText(pending.purgeAt);

  const restore = async () => {
    setBusy(true);
    const r = await accountApi(pending.id).me.deletion.restore();
    setBusy(false);
    if (r.ok) setPending(null);
    else showAlert("Not restored", r.status === 0 ? "Restoring your account needs a connection." : "Couldn't restore your account. Please try again.");
  };
  const signOut = async () => {
    setBusy(true);
    try {
      await auth.endSession(pending.id);
      notes.discardParked(pending.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible transparent={false} animationType="fade" onRequestClose={() => {}} statusBarTranslucent>
      <View style={s.screen} accessibilityViewIsModal testID="deletion-gate">
        <Text style={s.title} accessibilityRole="header">
          Account scheduled for deletion
        </Text>
        <Text style={s.body}>
          {auth.activeEmail ?? "This account"} and everything in it will be permanently deleted{when ? ` on ${when}` : " soon"}. You can restore it any time before then.
        </Text>
        <Text style={s.meta}>A subscription on the JustNoted website was already cancelled and isn't restored.</Text>
        <Pressable onPress={() => void restore()} disabled={busy} style={[s.primary, busy && { opacity: 0.5 }]} accessibilityRole="button">
          <Text style={s.primaryText}>Restore my account</Text>
        </Pressable>
        <Pressable onPress={() => void signOut()} disabled={busy} style={s.secondary} accessibilityRole="button">
          <Text style={s.secondaryText}>Sign out</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center", padding: space.xl, gap: space.md },
    title: { color: colors.ink, fontSize: type.heading, fontWeight: "700", textAlign: "center" },
    body: { color: colors.ink3, fontSize: type.body, lineHeight: 22, textAlign: "center" },
    meta: { color: colors.ink4, fontSize: type.meta, textAlign: "center" },
    primary: { backgroundColor: colors.accentFill, borderRadius: radius.md, paddingVertical: space.md, paddingHorizontal: space.xl, marginTop: space.md },
    primaryText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "700" },
    secondary: { paddingVertical: space.sm, paddingHorizontal: space.lg },
    secondaryText: { color: colors.ink3, fontSize: type.body },
  });
