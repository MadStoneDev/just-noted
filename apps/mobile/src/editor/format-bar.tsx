// The native formatting bar above the keyboard (PLAN.md §2). Each button sends
// a `command` over the bridge; the editor runs the web toolbar's own command
// (packages/editor-web/format-commands.ts) and reports input first, so a tap
// in the first second after opening still saves. Lit buttons follow the
// editor's `selection` messages.
//
// It's there whenever the note is being edited, the title included (the
// buttons rest then: a title has no formatting), so the microphone always is.
import type { ActiveState } from "@justnoted/editor-web/active-state";
import type { FormatCommand } from "@justnoted/editor-web/bridge";
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBlockquote,
  IconBold,
  IconCode,
  IconCornerDownLeft,
  IconH1,
  IconH2,
  IconH3,
  IconIndentDecrease,
  IconIndentIncrease,
  IconItalic,
  IconKeyboardHide,
  IconLink,
  IconList,
  IconListCheck,
  IconListNumbers,
  IconMicrophone,
  IconStrikethrough,
} from "@/components/icons";
import * as haptics from "@/lib/haptics";
import type { ComponentType } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useTheme, type Theme } from "@/theme";

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

interface Button {
  key: string;
  label: string;
  icon: Icon;
  command: FormatCommand;
  active?: (a: ActiveState) => boolean;
  /** Greyed out and inert when this says it can't act (indent on a list's first item…). */
  enabled?: (a: ActiveState) => boolean;
}

const BUTTONS: Button[] = [
  { key: "undo", label: "Undo", icon: IconArrowBackUp, command: { name: "undo" } },
  { key: "redo", label: "Redo", icon: IconArrowForwardUp, command: { name: "redo" } },
  { key: "bold", label: "Bold", icon: IconBold, command: { name: "bold" }, active: (a) => a.strong },
  { key: "italic", label: "Italic", icon: IconItalic, command: { name: "italic" }, active: (a) => a.emphasis },
  { key: "strike", label: "Strikethrough", icon: IconStrikethrough, command: { name: "strike" }, active: (a) => a.strike },
  { key: "h1", label: "Heading 1", icon: IconH1, command: { name: "heading", level: 1 }, active: (a) => a.heading === 1 },
  { key: "h2", label: "Heading 2", icon: IconH2, command: { name: "heading", level: 2 }, active: (a) => a.heading === 2 },
  { key: "h3", label: "Heading 3", icon: IconH3, command: { name: "heading", level: 3 }, active: (a) => a.heading === 3 },
  { key: "bullet", label: "Bulleted list", icon: IconList, command: { name: "list", kind: "bullet" }, active: (a) => a.bulletList && !a.task },
  { key: "ordered", label: "Numbered list", icon: IconListNumbers, command: { name: "list", kind: "ordered" }, active: (a) => a.orderedList },
  { key: "checklist", label: "Checklist", icon: IconListCheck, command: { name: "checklist" }, active: (a) => a.task },
  { key: "outdent", label: "Outdent", icon: IconIndentDecrease, command: { name: "outdent" }, enabled: (a) => a.canOutdent },
  { key: "indent", label: "Indent", icon: IconIndentIncrease, command: { name: "indent" }, enabled: (a) => a.canIndent },
  { key: "quote", label: "Quote", icon: IconBlockquote, command: { name: "blockquote" }, active: (a) => a.blockquote },
  { key: "code", label: "Inline code", icon: IconCode, command: { name: "code" }, active: (a) => a.code },
  { key: "link", label: "Link", icon: IconLink, command: { name: "link" }, active: (a) => a.link },
  { key: "lineBreak", label: "Line break", icon: IconCornerDownLeft, command: { name: "lineBreak" } },
];

/** The bar's height without any bottom inset (note-editor.tsx lays out around it). */
export const FORMAT_BAR_HEIGHT = 46;

export function FormatBar({
  active,
  inTitle,
  onCommand,
  onDismissKeyboard,
  onSpeak,
}: {
  active: ActiveState | null;
  /** The title is being typed: nothing to format, the microphone stays. */
  inTitle: boolean;
  onCommand: (c: FormatCommand) => void;
  onDismissKeyboard: () => void;
  /** "Speak into this note" (null: switched off). */
  onSpeak: (() => void) | null;
}) {
  const theme = useTheme();
  const s = styles(theme);
  // Positioned on the keyboard (and above the OS bars) by note-editor.tsx.
  return (
    <View style={s.bar} accessibilityRole="toolbar">
      <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={s.row}>
        {BUTTONS.map((b) => {
          const on = !inTitle && !!(active && b.active?.(active));
          const enabled = !inTitle && (!b.enabled || (!!active && b.enabled(active)));
          const I = b.icon;
          return (
            <Pressable
              key={b.key}
              disabled={!enabled}
              onPress={() => {
                haptics.select();
                onCommand(b.command);
              }}
              accessibilityRole="button"
              accessibilityLabel={b.label}
              accessibilityState={{ selected: on, disabled: !enabled }}
              hitSlop={4}
              style={({ pressed }) => [s.btn, on && s.btnOn, pressed && s.btnPressed]}
            >
              <I size={20} strokeWidth={1.8} color={on ? theme.colors.accentText : enabled ? theme.colors.ink2 : theme.colors.ink5} />
            </Pressable>
          );
        })}
      </ScrollView>
      {/* Always in sight at the right end, outside the scrolling buttons. */}
      {onSpeak ? (
        <Pressable onPress={onSpeak} accessibilityRole="button" accessibilityLabel="Speak into this note" hitSlop={{ top: 4, bottom: 4 }} style={({ pressed }) => [s.hide, pressed && s.btnPressed]} testID="speak-into-note">
          <IconMicrophone size={20} strokeWidth={1.8} color={theme.colors.accentText} />
        </Pressable>
      ) : null}
      <Pressable onPress={onDismissKeyboard} accessibilityRole="button" accessibilityLabel="Hide keyboard" hitSlop={4} style={s.hide}>
        <IconKeyboardHide size={20} strokeWidth={1.8} color={theme.colors.ink3} />
      </Pressable>
    </View>
  );
}

const styles = ({ colors, space, radius }: Theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      height: FORMAT_BAR_HEIGHT,
      backgroundColor: colors.panel,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    row: { paddingHorizontal: space.xs, alignItems: "center" },
    btn: { width: 42, height: 38, alignItems: "center", justifyContent: "center", borderRadius: radius.sm, marginHorizontal: 1 },
    btnOn: { backgroundColor: colors.accentTint },
    btnPressed: { backgroundColor: colors.raisedSoft },
    hide: {
      width: FORMAT_BAR_HEIGHT,
      height: FORMAT_BAR_HEIGHT,
      alignItems: "center",
      justifyContent: "center",
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: colors.hairline,
    },
  });
