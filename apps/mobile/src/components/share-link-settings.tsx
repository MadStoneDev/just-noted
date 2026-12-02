// The share sheet's link settings (milestone e): the web's "Anyone with the
// link" section (share-note-button.tsx). Access level (Off / Can view /
// Can edit; Published is "soon" there too), the link with Copy, and, while
// the link is on: Password, Expires (a date) and Hide my name. Each change
// saves at once, as on the web, through PUT /api/v1/notes/:id/share/link
// (the web's own code: a Can edit link needs Scribe). The password is only
// sent when it changes: switching it on with nothing typed keeps the old one.
import type { ShareState } from "@justnoted/api-client";
import DateTimePicker, { type DateTimePickerEvent } from "@react-native-community/datetimepicker";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { IconCheck, IconClock, IconCopy, IconEyeOff, IconLock } from "@/components/icons";
import {
  dateKey,
  expiryLabel,
  hideNameDisabled,
  LINK_HINT,
  LINK_LABEL,
  LINK_LEVELS,
  linkDraftFrom,
  pickerDate,
  type LinkDraft,
  type LinkPermission,
} from "@/collab/link-rules";
import { shareLink } from "@/collab/share-rules";
import * as haptics from "@/lib/haptics";
import { useTheme, type Theme } from "@/theme";

export function ShareLinkSettings({
  info,
  busy,
  onSave,
}: {
  info: ShareState;
  busy: boolean;
  /** Save these settings; resolves true when the server took them. */
  onSave: (draft: LinkDraft) => Promise<boolean>;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const [draft, setDraft] = useState<LinkDraft>(() => linkDraftFrom(info));
  const [picking, setPicking] = useState(false);
  const [copied, setCopied] = useState(false);
  // A fresh server state (after a save, or someone else's change) resets the sheet.
  useEffect(() => {
    setDraft(linkDraftFrom(info));
  }, [info]);

  const save = async (next: LinkDraft) => {
    setDraft(next);
    const ok = await onSave(next);
    if (!ok) setDraft(linkDraftFrom(info));
  };
  const canEditLink = info.canCollaborate !== false;
  const on = draft.linkPermission !== "off";
  const url = info.shortcode && on ? shareLink(info.shortcode) : null;

  const setLevel = (p: LinkPermission) => {
    if (busy || p === draft.linkPermission) return;
    if (p === "edit" && !canEditLink) return;
    haptics.select();
    void save({ ...draft, linkPermission: p, isAnonymous: p === "edit" ? false : draft.isAnonymous });
  };

  const onDate = (e: DateTimePickerEvent, d?: Date) => {
    if (Platform.OS === "android") setPicking(false);
    if (e.type !== "set" || !d) return;
    void save({ ...draft, useExpiry: true, expiryDate: dateKey(d) });
  };

  const today = new Date();
  return (
    <View style={s.wrap}>
      <Text style={s.label}>Anyone with the link</Text>
      <View style={s.levels} accessibilityRole="radiogroup">
        {LINK_LEVELS.map((p) => {
          const gated = p === "edit" && !canEditLink;
          const sel = draft.linkPermission === p;
          return (
            <Pressable
              key={p}
              onPress={() => setLevel(p)}
              disabled={busy || gated}
              style={[s.level, sel && s.levelOn, gated && s.dim]}
              accessibilityRole="radio"
              accessibilityState={{ selected: sel, disabled: busy || gated }}
              accessibilityLabel={gated ? "Can edit, a Scribe feature" : LINK_LABEL[p]}
            >
              <Text style={[s.levelText, sel && s.levelTextOn]}>{LINK_LABEL[p]}</Text>
              {gated ? <Text style={s.badge}>Scribe</Text> : null}
            </Pressable>
          );
        })}
        <View style={[s.level, s.dim]} accessibilityLabel="Published, coming soon">
          <Text style={s.levelText}>{LINK_LABEL.published}</Text>
          <Text style={s.soon}>soon</Text>
        </View>
      </View>
      <Text style={s.hint}>{LINK_HINT[draft.linkPermission]}</Text>

      {url ? (
        <View style={s.urlRow}>
          <Text style={s.url} numberOfLines={1} selectable>
            {url}
          </Text>
          <Pressable
            onPress={async () => {
              await Clipboard.setStringAsync(url);
              haptics.tap();
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            style={s.copy}
            accessibilityRole="button"
            accessibilityLabel="Copy link"
          >
            {copied ? <IconCheck size={16} color={theme.colors.accentOnFill} /> : <IconCopy size={16} color={theme.colors.accentOnFill} />}
            <Text style={s.copyText}>{copied ? "Copied" : "Copy"}</Text>
          </Pressable>
        </View>
      ) : null}

      {on ? (
        <View style={s.switches}>
          <View style={s.switchRow}>
            <IconLock size={16} color={theme.colors.ink3} />
            <Text style={s.switchLabel}>Password</Text>
            <Switch
              value={draft.usePassword}
              disabled={busy}
              onValueChange={(v) => {
                haptics.select();
                if (v) setDraft({ ...draft, usePassword: true });
                else void save({ ...draft, usePassword: false, password: "" });
              }}
              accessibilityLabel="Password"
            />
          </View>
          {draft.usePassword ? (
            <TextInput
              value={draft.password}
              onChangeText={(t) => setDraft({ ...draft, password: t })}
              placeholder={info.hasPassword ? "Leave blank to keep current" : "Set a password"}
              placeholderTextColor={theme.colors.ink5}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => draft.password && void save(draft)}
              onBlur={() => draft.password && void save(draft)}
              style={s.input}
              accessibilityLabel="Link password"
            />
          ) : null}

          <View style={[s.switchRow, s.divider]}>
            <IconClock size={16} color={theme.colors.ink3} />
            <Text style={s.switchLabel}>Expires</Text>
            <Switch
              value={draft.useExpiry}
              disabled={busy}
              onValueChange={(v) => {
                haptics.select();
                if (v) {
                  setDraft({ ...draft, useExpiry: true });
                  setPicking(true);
                } else {
                  setPicking(false);
                  void save({ ...draft, useExpiry: false, expiryDate: "" });
                }
              }}
              accessibilityLabel="Expires"
            />
          </View>
          {draft.useExpiry ? (
            <Pressable onPress={() => setPicking((p) => !p)} style={s.input} accessibilityRole="button" accessibilityLabel="Expiry date">
              <Text style={[s.dateText, !draft.expiryDate && { color: theme.colors.ink5 }]}>{expiryLabel(draft.expiryDate)}</Text>
            </Pressable>
          ) : null}
          {draft.useExpiry && picking ? (
            <DateTimePicker
              value={pickerDate(draft.expiryDate)}
              mode="date"
              minimumDate={today}
              display={Platform.OS === "ios" ? "inline" : "default"}
              onChange={onDate}
            />
          ) : null}

          <View style={[s.switchRow, s.divider]}>
            <IconEyeOff size={16} color={theme.colors.ink3} />
            <View style={{ flex: 1 }}>
              <Text style={[s.switchLabel, hideNameDisabled(draft.linkPermission) && s.dim]}>Hide my name</Text>
              {hideNameDisabled(draft.linkPermission) ? <Text style={s.switchHint}>Edits stay attributable</Text> : null}
            </View>
            <Switch
              value={draft.isAnonymous && !hideNameDisabled(draft.linkPermission)}
              disabled={busy || hideNameDisabled(draft.linkPermission)}
              onValueChange={(v) => (haptics.select(), void save({ ...draft, isAnonymous: v }))}
              accessibilityLabel="Hide my name"
            />
          </View>
        </View>
      ) : null}
      {canEditLink ? null : <Text style={s.hint}>Letting people edit is a Scribe feature.</Text>}
    </View>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    wrap: { marginTop: space.md, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    label: { color: colors.ink2, fontSize: type.body, fontWeight: "600", marginBottom: space.sm },
    levels: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    level: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.sm, backgroundColor: colors.raisedSoft },
    levelOn: { backgroundColor: colors.accentTint },
    levelText: { color: colors.ink3, fontSize: type.label, fontWeight: "600" },
    levelTextOn: { color: colors.accentText },
    badge: { color: colors.accentText, fontSize: 10, fontWeight: "700" },
    soon: { color: colors.ink5, fontSize: 10 },
    dim: { opacity: 0.45 },
    hint: { color: colors.ink4, fontSize: type.meta, marginTop: space.sm },
    urlRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.sm },
    url: { flex: 1, color: colors.ink2, fontSize: type.meta, paddingHorizontal: space.md, paddingVertical: 10, borderRadius: radius.md, backgroundColor: colors.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline },
    copy: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.md, height: 40, borderRadius: radius.md, backgroundColor: colors.accentFill },
    copyText: { color: colors.accentOnFill, fontSize: type.label, fontWeight: "700" },
    switches: { marginTop: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline, paddingHorizontal: space.md },
    switchRow: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    switchLabel: { flex: 1, color: colors.ink, fontSize: type.body },
    switchHint: { color: colors.ink4, fontSize: type.meta },
    input: {
      color: colors.ink,
      fontSize: type.body,
      paddingHorizontal: space.md,
      paddingVertical: 10,
      borderRadius: radius.md,
      backgroundColor: colors.raised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      marginBottom: space.sm,
    },
    dateText: { color: colors.ink, fontSize: type.body },
  });
