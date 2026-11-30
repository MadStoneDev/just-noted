// Guest recovery key (PLAN.md §4): create or regenerate it (shown once, as on
// the web), or recover this phone's guest notes from a key made on the web or
// another phone. Recovering adopts the recovered guest id, merges this phone's
// own guest notes into it (mergeDeviceNotes, server side) and reloads.
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { api } from "@/sync/api";
import { adoptGuestId, guestIdentity } from "@/sync/guest-identity";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

export default function Recovery() {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [exists, setExists] = useState<boolean | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.guest.recoveryStatus().then((r) => setExists(r.ok ? r.exists : null));
  }, []);

  const create = async () => {
    const go = async () => {
      setBusy(true);
      setError(null);
      const r = await api.guest.createRecoveryKey();
      setBusy(false);
      if (r.ok) {
        setKey(r.key);
        setExists(true);
      } else setError(r.status === 0 ? "You're offline. Try again with a connection." : "Couldn't create a recovery key right now.");
    };
    if (exists) {
      Alert.alert("Make a new recovery key?", "Your old key stops working.", [
        { text: "Cancel", style: "cancel" },
        { text: "Make a new key", style: "destructive", onPress: () => void go() },
      ]);
    } else void go();
  };

  const recover = async () => {
    const k = input.trim();
    if (!k) return;
    setBusy(true);
    setError(null);
    try {
      // Unsynced guest edits first, so nothing typed here is left behind.
      const guest = notes.engineFor("redis");
      await guest?.drain();
      if (guest && guest.store.outbox().length > 0) {
        setError("Some local notes haven't synced yet. Connect to the internet, then try again.");
        return;
      }
      const before = (await guestIdentity()).guestId;
      const r = await api.guest.recover(k);
      if (!r.ok) {
        setError(r.status === 0 ? "You're offline. Try again with a connection." : r.error || "That recovery key isn't valid.");
        return;
      }
      if (r.guestId.toLowerCase() === before.toLowerCase()) {
        setError("That's this phone's own key: nothing to recover.");
        return;
      }
      await adoptGuestId(r.guestId);
      const merged = await api.guest.merge(before);
      notes.reloadGuest();
      setInput("");
      Alert.alert(
        "Notes recovered",
        merged.ok
          ? "Your recovered notes are in your local notes, along with the ones already on this phone."
          : "Your recovered notes are in your local notes. This phone's earlier notes couldn't be merged right now; they stay on the server under the old key.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Text style={s.h}>Your recovery key</Text>
      <Text style={s.p}>
        Local notes belong to this phone. A recovery key lets you get them back on another phone or on the website, or after
        reinstalling the app. We only keep a fingerprint of it, so it can only be shown once.
      </Text>
      {key ? (
        <View style={s.keyBox}>
          <Text selectable style={s.key} accessibilityLabel={`Recovery key ${key}`}>
            {key}
          </Text>
          <Pressable onPress={() => void Share.share({ message: key })} accessibilityRole="button" style={s.secondary}>
            <Text style={s.secondaryText}>Save or share…</Text>
          </Pressable>
          <Text style={s.small}>Keep it somewhere safe. Anyone with it can read your local notes.</Text>
        </View>
      ) : (
        <Pressable onPress={create} disabled={busy || exists === null} style={[s.primary, (busy || exists === null) && s.disabled]} accessibilityRole="button">
          <Text style={s.primaryText}>{exists ? "Make a new recovery key" : "Create a recovery key"}</Text>
        </Pressable>
      )}
      {exists === null && !key ? <Text style={s.small}>Checking… (needs a connection)</Text> : null}

      <View style={s.sep} />

      <Text style={s.h}>Recover notes</Text>
      <Text style={s.p}>Enter a recovery key from the website or another phone. Notes already on this phone are kept and merged in.</Text>
      <TextInput
        value={input}
        onChangeText={setInput}
        placeholder="XXXX-XXXX-XXXX-XXXX"
        placeholderTextColor={theme.colors.ink5}
        autoCapitalize="characters"
        autoCorrect={false}
        style={s.input}
        accessibilityLabel="Recovery key"
        editable={!busy}
      />
      <Pressable onPress={recover} disabled={busy || !input.trim()} style={[s.primary, (busy || !input.trim()) && s.disabled]} accessibilityRole="button">
        {busy ? <ActivityIndicator color={theme.colors.accentOnFill} /> : <Text style={s.primaryText}>Recover</Text>}
      </Pressable>
      {error ? <Text style={s.error}>{error}</Text> : null}
    </ScrollView>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    content: { padding: space.xl, gap: space.md },
    h: { color: colors.ink, fontSize: type.title + 1, fontWeight: "700" },
    p: { color: colors.ink3, fontSize: type.body, lineHeight: 23 },
    small: { color: colors.ink4, fontSize: type.meta },
    keyBox: { backgroundColor: colors.raised, borderRadius: radius.lg, padding: space.lg, gap: space.md, borderWidth: 1, borderColor: colors.accentTintBorder },
    key: { color: colors.ink, fontSize: 22, fontWeight: "700", letterSpacing: 1.5, textAlign: "center", fontVariant: ["tabular-nums"] },
    primary: { backgroundColor: colors.accentFill, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center" },
    primaryText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
    secondary: { alignItems: "center", paddingVertical: space.sm },
    secondaryText: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    disabled: { opacity: 0.5 },
    sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginVertical: space.lg },
    input: {
      borderWidth: 1,
      borderColor: colors.borderControl,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.md,
      color: colors.ink,
      fontSize: type.body,
      backgroundColor: colors.raised,
    },
    error: { color: colors.dangerStrong, fontSize: type.meta },
  });
