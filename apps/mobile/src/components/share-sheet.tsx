// Share a note (milestone e): the people part of the web's share sheet
// (src/components/share-note-button.tsx). Add someone by email as "Can view"
// or "Can edit", change a person's role, remove them, or stop sharing. The
// server runs the web's own code (POST /api/v1/notes/:id/share), so the
// rules and plan limits are the web's: editors need Scribe, and the plan caps
// how many. Sharing needs a connection and says so.
//
// Below the people: the link's settings (ShareLinkSettings, the web's "Anyone
// with the link": access level, password, expiry, hide my name). A note shared
// only with people still has a link they can open, which "Copy link" copies.
import type { ShareRole, ShareState } from "@justnoted/api-client";
import type { CombinedNote } from "@justnoted/core";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { confirm, showAlert } from "@/components/dialog";
import { IconCopy, IconUserPlus, IconX } from "@/components/icons";
import { ShareLinkSettings } from "@/components/share-link-settings";
import { linkSaveInput, viewsLabel, type LinkDraft } from "@/collab/link-rules";
import { sharesChanged } from "@/collab/use-collab";
import { shareErrorText, shareLink } from "@/collab/share-rules";
import * as haptics from "@/lib/haptics";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { router } from "expo-router";
import { useBilling } from "@/billing/billing-provider";

export function ShareSheet({ note, visible, onClose }: { note: CombinedNote; visible: boolean; onClose: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const billing = useBilling();
  const accountId = notes.accountId;
  const [info, setInfo] = useState<ShareState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ShareRole>("view");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoadError(null);
    const r = await accountApi(accountId).sharing.get(note.id);
    if (r.ok) setInfo(r);
    else setLoadError(r.status === 0 || r.status >= 500 ? "Sharing needs a connection." : shareErrorText(r.error, r.body));
  }, [accountId, note.id]);

  useEffect(() => {
    if (!visible) return;
    setInfo(null);
    setEmail("");
    setRole("view");
    void load();
  }, [visible, load]);

  const after = async (r: { ok: boolean; status: number; error?: string; body?: Record<string, unknown> }, okMsg?: string) => {
    if (!r.ok) {
      const offline = r.status === 0 || (r.status >= 500 && r.error !== "COLLAB_LIMIT");
      showAlert("Couldn't change sharing", offline ? "Sharing needs a connection. Try again when you're online." : shareErrorText(r.error ?? "", r.body));
      return false;
    }
    if (okMsg) haptics.success();
    sharesChanged(note.id);
    await load();
    return true;
  };

  const add = async () => {
    const e = email.trim();
    if (!accountId || !e || busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      showAlert("Share by email", "Enter the email address of their JustNoted account.");
      return;
    }
    setBusy("add");
    const r = await accountApi(accountId).sharing.add(note.id, e, role);
    setBusy(null);
    if (await after(r, "added")) setEmail("");
  };

  const setPersonRole = async (username: string, next: ShareRole) => {
    if (!accountId || busy) return;
    haptics.select();
    setBusy(username);
    const r = await accountApi(accountId).sharing.setRole(note.id, username, next);
    setBusy(null);
    await after(r);
  };

  const remove = async (username: string) => {
    if (!accountId || busy) return;
    const ok = await confirm({ title: `Remove @${username}?`, message: "They lose access to this note.", confirmLabel: "Remove", destructive: true });
    if (!ok) return;
    setBusy(username);
    const r = await accountApi(accountId).sharing.remove(note.id, username);
    setBusy(null);
    await after(r);
  };

  const stop = async () => {
    if (!accountId || busy) return;
    const ok = await confirm({ title: "Stop sharing?", message: "Everyone loses access, and the link stops working.", confirmLabel: "Stop sharing", destructive: true });
    if (!ok) return;
    setBusy("stop");
    const r = await accountApi(accountId).sharing.stop(note.id);
    setBusy(null);
    await after(r);
  };

  const saveLink = async (d: LinkDraft): Promise<boolean> => {
    if (!accountId || busy) return false;
    setBusy("link");
    const r = await accountApi(accountId).sharing.setLink(note.id, linkSaveInput(d));
    setBusy(null);
    if (!r.ok) {
      const offline = r.status === 0 || r.status >= 500;
      showAlert("Couldn't change the link", offline ? "Sharing needs a connection. Try again when you're online." : shareErrorText(r.error ?? "", r.body));
      return false;
    }
    sharesChanged(note.id);
    setInfo(r);
    return true;
  };

  const copyLink = async () => {
    if (!info?.shortcode) return;
    await Clipboard.setStringAsync(shareLink(info.shortcode));
    haptics.tap();
    showAlert("Link copied", "People you've shared the note with can open it with this link.");
  };

  const canEditRole = info?.canCollaborate !== false;
  const shared = !!info && (info.users.length > 0 || info.linkPermission !== "off");

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Share">
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={s.head}>
          <Text style={s.title} accessibilityRole="header" numberOfLines={1}>
            Share “{note.title || "Untitled"}”
          </Text>
          {busy || (!info && !loadError) ? <ActivityIndicator size="small" color={theme.colors.accentText} /> : null}
        </View>
        {info?.shortcode ? <Text style={s.views}>{viewsLabel(info.viewCount)}</Text> : null}

        {loadError ? (
          <Text style={s.hint}>{loadError}</Text>
        ) : (
          <>
            <View style={s.addRow}>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="Email address"
                placeholderTextColor={theme.colors.ink5}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="send"
                onSubmitEditing={add}
                style={s.input}
                accessibilityLabel="Email address to share with"
                editable={!!info}
              />
              <Pressable onPress={add} disabled={!info || !email.trim() || !!busy} style={[s.addBtn, (!info || !email.trim()) && s.disabled]} accessibilityRole="button" accessibilityLabel="Share">
                <IconUserPlus size={18} color={theme.colors.accentOnFill} strokeWidth={2} />
              </Pressable>
            </View>
            <View style={s.roles} accessibilityRole="radiogroup">
              {(["view", "edit"] as const).map((r) => {
                const disabled = r === "edit" && !canEditRole;
                return (
                  <Pressable
                    key={r}
                    onPress={() => !disabled && (haptics.select(), setRole(r))}
                    style={[s.role, role === r && s.roleOn, disabled && s.disabled]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: role === r, disabled }}
                  >
                    <Text style={[s.roleText, role === r && s.roleTextOn]}>{r === "edit" ? "Can edit" : "Can view"}</Text>
                  </Pressable>
                );
              })}
            </View>
            {!canEditRole ? (
              <Text style={s.hint}>
                Editing together is a Scribe feature.
                {billing.canUpsell ? (
                  <Text style={s.hintLink} onPress={() => router.push("/scribe")} accessibilityRole="link">
                    {" "}Get Scribe
                  </Text>
                ) : null}
              </Text>
            ) : null}

            <ScrollView style={{ maxHeight: 520 }} keyboardShouldPersistTaps="handled">
              {info && info.users.length === 0 ? <Text style={s.hint}>Not shared with anyone yet.</Text> : null}
              {info?.users.map((u) => (
                <View key={u.username} style={s.person}>
                  <Text style={s.personName} numberOfLines={1}>
                    @{u.username}
                  </Text>
                  <Pressable
                    onPress={() => setPersonRole(u.username, u.role === "edit" ? "view" : "edit")}
                    disabled={!!busy || (u.role === "view" && !canEditRole)}
                    style={s.personRole}
                    accessibilityRole="button"
                    accessibilityLabel={`@${u.username}: ${u.role === "edit" ? "Can edit" : "Can view"}. Tap to change.`}
                  >
                    <Text style={s.personRoleText}>{u.role === "edit" ? "Can edit" : "Can view"}</Text>
                  </Pressable>
                  <Pressable onPress={() => remove(u.username)} hitSlop={8} style={s.iconBtn} accessibilityRole="button" accessibilityLabel={`Remove @${u.username}`}>
                    <IconX size={18} color={theme.colors.ink4} />
                  </Pressable>
                </View>
              ))}
              {info ? <ShareLinkSettings info={info} busy={!!busy} onSave={saveLink} /> : null}
            </ScrollView>

            {shared ? (
              <View style={s.footer}>
                {info?.shortcode ? (
                  <Pressable onPress={copyLink} style={s.footerBtn} accessibilityRole="button">
                    <IconCopy size={18} color={theme.colors.accentText} />
                    <Text style={s.footerText}>Copy link</Text>
                  </Pressable>
                ) : null}
                <Pressable onPress={stop} style={s.footerBtn} accessibilityRole="button">
                  <Text style={[s.footerText, { color: theme.colors.dangerStrong }]}>Stop sharing</Text>
                </Pressable>
              </View>
            ) : null}
          </>
        )}
      </KeyboardAvoidingView>
    </BottomSheet>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.md },
    title: { flex: 1, color: colors.ink, fontSize: type.title, fontWeight: "700" },
    views: { color: colors.ink4, fontSize: type.meta, marginTop: -space.sm, marginBottom: space.sm },
    hint: { color: colors.ink3, fontSize: type.meta, marginVertical: space.sm },
    hintLink: { color: colors.accentText, fontWeight: "600" },
    addRow: { flexDirection: "row", gap: space.sm, alignItems: "center" },
    input: {
      flex: 1,
      color: colors.ink,
      fontSize: type.body,
      paddingHorizontal: space.md,
      paddingVertical: 10,
      borderRadius: radius.md,
      backgroundColor: colors.raised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    addBtn: { width: 44, height: 44, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentFill },
    disabled: { opacity: 0.4 },
    roles: { flexDirection: "row", gap: space.sm, marginTop: space.sm, marginBottom: space.sm },
    role: { paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.sm, backgroundColor: colors.raisedSoft },
    roleOn: { backgroundColor: colors.accentTint },
    roleText: { color: colors.ink3, fontSize: type.label, fontWeight: "600" },
    roleTextOn: { color: colors.accentText },
    person: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    personName: { flex: 1, color: colors.ink, fontSize: type.body },
    personRole: { paddingHorizontal: space.sm, paddingVertical: 4, borderRadius: radius.sm, backgroundColor: colors.raisedSoft },
    personRoleText: { color: colors.ink2, fontSize: type.label, fontWeight: "600" },
    iconBtn: { padding: space.xs },
    footer: { flexDirection: "row", justifyContent: "space-between", marginTop: space.md },
    footerBtn: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingVertical: space.sm },
    footerText: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
  });
