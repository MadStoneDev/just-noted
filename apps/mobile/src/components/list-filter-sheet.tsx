// The notes list's sort and filter sheet: the web's options, names and order
// (core list-options): Sort (Manual, the default; Last edited; Created;
// Title A–Z; Notebook), Source (All / Local / Cloud), Pinned (All / Pinned /
// Unpinned) and Tags (tick any: a note with any of them shows; most used
// first; a search box over 8 tags; inside a notebook only the tags used
// there). Rules: lib/list-filter.ts.
import type { Tag } from "@justnoted/core";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { IconCheck, IconSearch, IconTag } from "@/components/icons";
import * as haptics from "@/lib/haptics";
import {
  PINNED_OPTIONS,
  searchTags,
  SORT_OPTIONS,
  SOURCE_OPTIONS,
  TAG_SEARCH_OVER,
  type FilterPinned,
  type FilterSource,
  type SortBy,
  type TagChoice,
} from "@/lib/list-filter";
import { useTheme, type Theme } from "@/theme";

export function ListFilterSheet({
  visible,
  onClose,
  sort,
  onSort,
  source,
  onSource,
  pinned,
  onPinned,
  showCloud,
  anyActive,
  choices,
  selected,
  onToggleTag,
  onClear,
  inNotebook,
  onNavigate,
}: {
  visible: boolean;
  onClose: () => void;
  sort: SortBy;
  onSort: (s: SortBy) => void;
  source: FilterSource;
  onSource: (s: FilterSource) => void;
  pinned: FilterPinned;
  onPinned: (p: FilterPinned) => void;
  /** Signed in: Cloud is a source (the web offers it only then too). */
  showCloud: boolean;
  /** Any filter or a non-default sort is on (Clear resets them all). */
  anyActive: boolean;
  choices: TagChoice[];
  selected: string[];
  onToggleTag: (t: Tag) => void;
  onClear: () => void;
  inNotebook: boolean;
  /** Before leaving for another screen (closes the drawer). */
  onNavigate?: () => void;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const [q, setQ] = useState("");
  const shown = useMemo(() => searchTags(choices, q), [choices, q]);

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="Sort and filter" maxHeight="85%">
      <View style={s.head}>
        <Text style={s.title}>Sort and filter</Text>
        {anyActive ? (
          <Pressable onPress={onClear} accessibilityRole="button" hitSlop={8}>
            <Text style={s.link}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        <Radio title="Sort" options={SORT_OPTIONS} value={sort} onChange={onSort} />
        <Radio title="Source" options={SOURCE_OPTIONS.filter((o) => showCloud || o.value !== "cloud")} value={source} onChange={onSource} />
        <Radio title="Pinned" options={PINNED_OPTIONS} value={pinned} onChange={onPinned} />

        <Text style={s.section}>Tags{inNotebook ? " in this notebook" : ""}</Text>
        {choices.length > TAG_SEARCH_OVER ? (
          <View style={s.search}>
            <IconSearch size={16} color={theme.colors.ink4} />
            <TextInput value={q} onChangeText={setQ} placeholder="Find a tag" placeholderTextColor={theme.colors.ink5} style={s.searchInput} autoCorrect={false} accessibilityLabel="Find a tag" />
          </View>
        ) : null}
        {choices.length === 0 ? (
          <Text style={s.empty}>{inNotebook ? "No tags on the notes in this notebook." : "No tags yet. Add one from a note's … menu."}</Text>
        ) : shown.length === 0 ? (
          <Text style={s.empty}>No tags match.</Text>
        ) : (
          shown.map(({ tag, count }) => {
            const on = selected.includes(tag.id);
            return (
              <Pressable
                key={tag.id}
                onPress={() => {
                  haptics.select();
                  onToggleTag(tag);
                }}
                style={({ pressed }) => [s.row, pressed && s.pressed]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${tag.name}, ${count} ${count === 1 ? "note" : "notes"}`}
              >
                <View style={[s.box, on && { backgroundColor: theme.colors.accentFill, borderColor: theme.colors.accentFill }]}>
                  {on ? <IconCheck size={14} color={theme.colors.accentOnFill} strokeWidth={2.5} /> : null}
                </View>
                <View style={[s.dot, { backgroundColor: tag.color }]} />
                <Text style={[s.rowText, { flex: 1 }]} numberOfLines={1}>
                  {tag.name}
                </Text>
                <Text style={s.count}>{count}</Text>
              </Pressable>
            );
          })
        )}
        {selected.length > 1 ? <Text style={s.hint}>Notes with any of the ticked tags show.</Text> : null}
        <Pressable
          onPress={() => {
            onClose();
            onNavigate?.();
            router.push("/tags");
          }}
          style={({ pressed }) => [s.row, pressed && s.pressed, { marginTop: 4 }]}
          accessibilityRole="button"
        >
          <IconTag size={18} color={theme.colors.accentText} strokeWidth={1.8} />
          <Text style={[s.rowText, { color: theme.colors.accentText }]}>Manage tags</Text>
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}

/** One section of single-choice rows (Sort, Source, Pinned). */
function Radio<T extends string>({ title, options, value, onChange }: { title: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <>
      <Text style={s.section} accessibilityRole="header">
        {title}
      </Text>
      <View accessibilityRole="radiogroup">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => {
                haptics.select();
                onChange(o.value);
              }}
              style={({ pressed }) => [s.row, pressed && s.pressed]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${title}: ${o.label}`}
            >
              <View style={[s.radio, on && s.radioOn]}>{on ? <View style={s.radioDot} /> : null}</View>
              <Text style={s.rowText}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: space.xs },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    link: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    section: { color: colors.ink4, fontSize: type.label, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.6, marginTop: space.md, marginBottom: space.xs },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm + 2, paddingHorizontal: space.xs, borderRadius: radius.sm },
    pressed: { backgroundColor: colors.raisedSoft },
    rowText: { color: colors.ink, fontSize: type.body },
    radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.borderControl, alignItems: "center", justifyContent: "center" },
    radioOn: { borderColor: colors.accentFill },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accentFill },
    box: { width: 20, height: 20, borderRadius: 5, borderWidth: 2, borderColor: colors.borderControl, alignItems: "center", justifyContent: "center" },
    dot: { width: 10, height: 10, borderRadius: 5 },
    count: { color: colors.ink4, fontSize: type.meta },
    search: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.canvas, borderRadius: radius.md, paddingHorizontal: space.md, marginBottom: space.xs },
    searchInput: { flex: 1, color: colors.ink, fontSize: type.body, paddingVertical: space.sm },
    empty: { color: colors.ink4, fontSize: type.meta, paddingVertical: space.sm },
    hint: { color: colors.ink4, fontSize: type.label, marginTop: space.xs },
  });
