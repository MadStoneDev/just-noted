// The link popover (the app): while the caret is in a link, a small bar above
// the link's line with the shortened URL (tap: opens it in the phone's
// browser), Edit (URL and text), Copy and Unlink. The editor finds the link
// and reports where it is (bridge `link`); this draws the bar and sends the
// edits back (`linkEdit`, `unlink`). It's placed above the link's line, or
// below it when there's no room above, so it never covers the line being
// typed. It goes when the caret leaves the link, on an outside tap (which
// moves the caret) or the Back button.
import type { CaretLink } from "@justnoted/editor-web/bridge";
import { openableUrl, shortenUrl } from "@justnoted/editor-web/link-at-caret";
import * as Clipboard from "expo-clipboard";
import * as haptics from "@/lib/haptics";
import { useEffect, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated from "react-native-reanimated";
import { useKeyboardLift } from "@/components/keyboard-lift";
import { IconCheck, IconCopy, IconExternalLink, IconPencil, IconUnlink } from "@/components/icons";
import { useTheme, type Theme } from "@/theme";

export const LINK_POPOVER_HEIGHT = 44;
const GAP = 6;

/** Where the bar goes (pure; tested): above the link's line, else below it. */
export function linkPopoverTop(rect: { y: number; h: number }, popH = LINK_POPOVER_HEIGHT, minTop = 4): number {
  const above = rect.y - popH - GAP;
  return above >= minTop ? above : rect.y + rect.h + GAP;
}

export function LinkPopover({
  link,
  width,
  onEdit,
  onUnlink,
}: {
  link: CaretLink | null;
  /** The editor's width (to keep the bar on screen). */
  width: number;
  onEdit: (href: string, text: string) => void;
  onUnlink: () => void;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const [editing, setEditing] = useState<CaretLink | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [link?.href]);

  if (!link && !editing) return null;
  const url = link ? openableUrl(link.href) : null;
  const barW = Math.min(width - 16, 300);
  const left = link ? Math.max(8, Math.min(link.rect.x, width - barW - 8)) : 8;

  return (
    <>
      {link ? (
        <View style={[s.bar, { top: linkPopoverTop(link.rect), left, maxWidth: barW }]} accessibilityRole="toolbar" accessibilityLabel="Link">
          <Pressable
            onPress={() => url && void Linking.openURL(url).catch(() => {})}
            disabled={!url}
            style={({ pressed }) => [s.url, pressed && s.pressed]}
            accessibilityRole="link"
            accessibilityLabel={`Open ${link.href}`}
            hitSlop={4}
          >
            <IconExternalLink size={14} color={url ? theme.colors.accentText : theme.colors.ink4} />
            <Text style={[s.urlText, !url && { color: theme.colors.ink4 }]} numberOfLines={1}>
              {shortenUrl(link.href, 28) || "(no URL)"}
            </Text>
          </Pressable>
          <Pressable onPress={() => setEditing(link)} style={({ pressed }) => [s.btn, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel="Edit link" hitSlop={4}>
            <IconPencil size={16} color={theme.colors.ink3} />
          </Pressable>
          <Pressable
            onPress={() => {
              void Clipboard.setStringAsync(link.href).then(() => {
                setCopied(true);
                haptics.select();
              });
            }}
            style={({ pressed }) => [s.btn, pressed && s.pressed]}
            accessibilityRole="button"
            accessibilityLabel={copied ? "Copied" : "Copy link"}
            hitSlop={4}
          >
            {copied ? <IconCheck size={16} color={theme.colors.accentText} /> : <IconCopy size={16} color={theme.colors.ink3} />}
          </Pressable>
          <Pressable onPress={onUnlink} style={({ pressed }) => [s.btn, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel="Remove link" hitSlop={4}>
            <IconUnlink size={16} color={theme.colors.ink3} />
          </Pressable>
        </View>
      ) : null}
      <LinkEditDialog
        link={editing}
        onDone={(r) => {
          setEditing(null);
          if (r) onEdit(r.href, r.text);
        }}
      />
    </>
  );
}

function LinkEditDialog({ link, onDone }: { link: CaretLink | null; onDone: (r: { href: string; text: string } | null) => void }) {
  const theme = useTheme();
  const s = styles(theme);
  const lift = useKeyboardLift(theme.space.xl);
  const [href, setHref] = useState("");
  const [text, setText] = useState("");
  useEffect(() => {
    if (link) {
      setHref(link.href);
      setText(link.text);
    }
  }, [link]);
  const save = () => {
    const h = href.trim();
    if (!h) return;
    onDone({ href: h, text: text.trim() ? text : link?.text ?? "" });
  };
  return (
    <Modal visible={!!link} transparent animationType="fade" onRequestClose={() => onDone(null)}>
      <Animated.View style={[s.scrim, lift]}>
        <View style={s.card}>
          <Text style={s.title}>Edit link</Text>
          <Text style={s.label}>URL</Text>
          <TextInput
            value={href}
            onChangeText={setHref}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://"
            placeholderTextColor={theme.colors.ink4}
            style={s.input}
            accessibilityLabel="Link URL"
          />
          <Text style={s.label}>Text</Text>
          <TextInput
            value={text}
            onChangeText={setText}
            returnKeyType="done"
            onSubmitEditing={save}
            placeholderTextColor={theme.colors.ink4}
            style={s.input}
            accessibilityLabel="Link text"
          />
          <View style={s.actions}>
            <Pressable onPress={() => onDone(null)} accessibilityRole="button" hitSlop={8}>
              <Text style={s.cancel}>Cancel</Text>
            </Pressable>
            <Pressable onPress={save} disabled={!href.trim()} accessibilityRole="button" hitSlop={8}>
              <Text style={[s.ok, !href.trim() && { color: theme.colors.ink4 }]}>Save</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = ({ colors, space, radius, type }: Theme) =>
  StyleSheet.create({
    bar: {
      position: "absolute",
      height: LINK_POPOVER_HEIGHT,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.raised,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      paddingHorizontal: space.xs,
      shadowColor: "#000",
      shadowOpacity: 0.18,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 6,
    },
    url: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.sm, height: 36, flexShrink: 1, borderRadius: radius.sm },
    urlText: { color: colors.accentText, fontSize: type.meta, flexShrink: 1 },
    btn: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
    pressed: { backgroundColor: colors.raisedSoft },
    scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", padding: space.xl },
    card: { backgroundColor: colors.raised, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.xs },
    label: { color: colors.ink3, fontSize: type.meta },
    input: {
      borderWidth: 1,
      borderColor: colors.borderControl,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      color: colors.ink,
      fontSize: type.body,
    },
    actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.xl, marginTop: space.sm },
    cancel: { color: colors.ink3, fontSize: type.body },
    ok: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
  });
