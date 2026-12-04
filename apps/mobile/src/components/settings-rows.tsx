// The grouped rows Settings uses, shared with the screens it opens (About,
// Plan, Scribe), so they all look the same.
import type React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { IconCheck, IconChevronRight, type IconSettings } from "@/components/icons";
import { useTheme, type Theme } from "@/theme";

export type RowIcon = typeof IconSettings;

export function Row({
  icon: I,
  label,
  detail,
  onPress,
  danger,
  value,
  last,
  disabled,
  testID,
}: {
  icon?: RowIcon;
  label: string;
  detail?: string;
  onPress?: () => void;
  danger?: boolean;
  /** Shown on the right (a count, a plan). */
  value?: string;
  last?: boolean;
  /** Greyed out (e.g. a page that isn't published yet). */
  disabled?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const s = rowStyles(theme);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress || disabled}
      testID={testID}
      style={({ pressed }) => [s.row, last && s.rowLast, pressed && s.pressed]}
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityState={disabled ? { disabled: true } : undefined}
    >
      {I ? <I size={20} strokeWidth={1.8} color={danger ? theme.colors.dangerStrong : disabled ? theme.colors.ink5 : theme.colors.ink3} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[s.label, danger && s.danger, disabled && s.disabled]}>{label}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
      </View>
      {value ? <Text style={s.value}>{value}</Text> : null}
      {onPress && !danger && !disabled ? <IconChevronRight size={18} color={theme.colors.ink5} /> : null}
    </Pressable>
  );
}

/** One option of a choice (a radio): a tick on the chosen one. */
export function ChoiceRow({
  label,
  detail,
  selected,
  onPress,
  last,
  testID,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  onPress: () => void;
  last?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const s = rowStyles(theme);
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [s.row, s.choice, last && s.rowLast, pressed && s.pressed]}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
    >
      <View style={{ flex: 1 }}>
        <Text style={s.label}>{label}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
      </View>
      {selected ? <IconCheck size={20} color={theme.colors.accentText} strokeWidth={2.2} /> : <View style={{ width: 20 }} />}
    </Pressable>
  );
}

/** A small heading inside a group, above a set of ChoiceRows. */
export function GroupCaption({ text }: { text: string }) {
  const theme = useTheme();
  const s = rowStyles(theme);
  return (
    <Text style={s.caption} accessibilityRole="header">
      {text}
    </Text>
  );
}

export function Section({ title, children, footer }: { title: string; children: React.ReactNode; footer?: string }) {
  const theme = useTheme();
  const s = rowStyles(theme);
  return (
    <>
      <Text style={s.section} accessibilityRole="header">
        {title}
      </Text>
      <View style={s.group}>{children}</View>
      {footer ? <Text style={s.footer}>{footer}</Text> : null}
    </>
  );
}

export const rowStyles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    section: { color: colors.ink4, fontSize: type.label, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, marginTop: space.xl, marginBottom: space.sm, marginHorizontal: space.lg },
    group: { marginHorizontal: space.lg, backgroundColor: colors.raised, borderRadius: radius.lg, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline },
    footer: { color: colors.ink4, fontSize: type.meta, marginTop: space.sm, marginHorizontal: space.lg + space.sm, lineHeight: 18 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    rowLast: { borderBottomWidth: 0 },
    choice: { paddingLeft: space.lg + 20 + space.md },
    caption: { color: colors.ink2, fontSize: type.meta, fontWeight: "600", paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: 2 },
    value: { color: colors.ink3, fontSize: type.meta },
    pressed: { backgroundColor: colors.raisedSoft },
    label: { color: colors.ink, fontSize: type.body },
    detail: { color: colors.ink4, fontSize: type.meta, marginTop: 2 },
    danger: { color: colors.dangerStrong },
    disabled: { color: colors.ink4 },
  });
