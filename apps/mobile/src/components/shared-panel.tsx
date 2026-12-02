// Notes shared with me (milestone e): the web's Shared view
// (shared-nav-list.tsx). Two lists, as the web's tabs: "With me" (people
// gave me access) and "Saved" (links I saved). Each shows its owner; my own
// tags show here only, with a tag filter. Recipient organisation, my view
// only: the web's sorts (Manual, Last edited (default), Last added,
// Title A–Z, By owner; remembered on the phone), pin (pinned first in every
// sort), hide ("With me" only; "Show hidden (n)" brings them back, faded),
// and in Manual: hold a note and drag it. A hold without moving, or a long
// press in the other sorts, opens Pin / Hide. Tapping opens it in the editor.
import type { SharedItem } from "@justnoted/api-client";
import { formatWhen } from "@justnoted/core";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { BottomSheet } from "@/components/bottom-sheet";
import { showAlert } from "@/components/dialog";
import { DragReorderProvider, DragRow, useDragReorder } from "@/components/drag-reorder";
import { IconArrowsSort, IconCheck, IconEye, IconEyeOff, IconPin } from "@/components/icons";
import { TagChip } from "@/components/tag-picker";
import { useSharedNotes } from "@/collab/shared-notes";
import {
  arrangeShared,
  DEFAULT_SHARED_SORT,
  hiddenCount,
  isSharedSort,
  reorderShared,
  SHARED_SORT_LABELS,
  SHARED_SORTS,
  sourceOfTab,
  type SharedSort,
  type SharedTab,
} from "@/collab/shared-rules";
import * as haptics from "@/lib/haptics";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

const SORT_PREF = "shared:sort";

type Row = SharedItem & { id: string };

export function SharedPanel({ onOpen }: { onOpen: (shortcode: string) => void }) {
  const theme = useTheme();
  const s = styles(theme);
  const notes = useNotes();
  const shared = useSharedNotes();
  const [tab, setTab] = useState<SharedTab>("withme");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [sort, setSortState] = useState<SharedSort>(() => {
    const v = notes.getPref(SORT_PREF);
    return isSharedSort(v) ? v : DEFAULT_SHARED_SORT;
  });
  const [sortOpen, setSortOpen] = useState(false);
  const [menuItem, setMenuItem] = useState<SharedItem | null>(null);

  const setSort = (v: SharedSort) => {
    haptics.select();
    setSortState(v);
    notes.setPref(SORT_PREF, v === DEFAULT_SHARED_SORT ? null : v);
    setSortOpen(false);
  };

  const usedTagIds = useMemo(() => new Set(shared.items.flatMap((i) => i.tagIds ?? [])), [shared.items]);
  const usedTags = notes.allTags.filter((t) => usedTagIds.has(t.id));
  const list = useMemo<Row[]>(
    () => arrangeShared(shared.items, { tab, sort, showHidden, tagId: tagFilter }).map((i) => ({ ...i, id: i.shortcode })),
    [shared.items, tab, sort, showHidden, tagFilter],
  );
  const withMeCount = shared.items.filter((i) => i.source === "granted").length;
  const savedCount = shared.items.filter((i) => i.source === "saved").length;
  const hidden = hiddenCount(shared.items);

  const manual = sort === "manual";
  const drag = useDragReorder<Row>({
    enabled: manual,
    onDrop: (id, targetId) => {
      const r = reorderShared(shared.items, list, tab, id, targetId);
      if (!r) return;
      void shared.reorder(sourceOfTab(tab), r.order, r.items).then((res) => {
        if (!res.ok) showAlert("Couldn't reorder", res.error);
      });
    },
    onHold: (id) => {
      const it = list.find((i) => i.shortcode === id);
      if (it) setMenuItem(it);
    },
  });

  const act = async (p: Promise<{ ok: true } | { ok: false; error: string }>) => {
    setMenuItem(null);
    const r = await p;
    if (!r.ok) showAlert("Couldn't change it", r.error);
  };

  if (!notes.signedIn) {
    return (
      <View style={s.panel}>
        <View style={s.head}>
          <Text style={s.heading} accessibilityRole="header">
            Shared
          </Text>
        </View>
        <Text style={s.empty}>Sign in to see notes shared with you, and to share yours.</Text>
      </View>
    );
  }

  const tabs: { key: SharedTab; label: string; count: number }[] = [
    { key: "withme", label: "With me", count: withMeCount },
    { key: "saved", label: "Saved", count: savedCount },
  ];

  return (
    <View style={s.panel}>
      <View style={s.head}>
        <Text style={s.heading} accessibilityRole="header">
          Shared
        </Text>
        <Pressable onPress={() => setSortOpen(true)} style={s.sortBtn} accessibilityRole="button" accessibilityLabel={`Sort: ${SHARED_SORT_LABELS[sort]}`}>
          <IconArrowsSort size={16} color={theme.colors.ink3} />
          <Text style={s.sortText}>{SHARED_SORT_LABELS[sort]}</Text>
        </Pressable>
      </View>
      <View style={s.tabs} accessibilityRole="tablist">
        {tabs.map((t) => {
          const on = tab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => (haptics.select(), setTab(t.key))}
              style={[s.tab, on && s.tabOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
            >
              <Text style={[s.tabText, on && s.tabTextOn]}>{t.label}</Text>
              {t.count > 0 ? <Text style={s.tabCount}>{t.count}</Text> : null}
            </Pressable>
          );
        })}
        <View style={{ flex: 1 }} />
        {tab === "withme" ? (
          <Pressable
            onPress={() => (haptics.select(), setShowHidden((v) => !v))}
            style={[s.chip, showHidden && s.chipOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: showHidden }}
            accessibilityLabel={showHidden ? "Showing hidden notes" : `Show hidden notes, ${hidden}`}
          >
            {showHidden ? <IconEye size={14} color={theme.colors.accentText} /> : <IconEyeOff size={14} color={theme.colors.ink3} />}
            <Text style={[s.chipText, showHidden && s.chipTextOn]}>{showHidden ? "Showing hidden" : hidden > 0 ? `Show hidden (${hidden})` : "Show hidden"}</Text>
          </Pressable>
        ) : null}
      </View>
      {usedTags.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tags} style={{ flexGrow: 0 }}>
          {usedTags.map((t) => (
            <Pressable
              key={t.id}
              onPress={() => (haptics.select(), setTagFilter((cur) => (cur === t.id ? null : t.id)))}
              accessibilityRole="button"
              accessibilityState={{ selected: tagFilter === t.id }}
              accessibilityLabel={`Tag ${t.name}`}
            >
              <TagChip tag={t} active={tagFilter === t.id} />
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {shared.stale && shared.items.length ? <Text style={s.stale}>Offline: showing the list from your last connection.</Text> : null}
      <View ref={drag.listView} style={{ flex: 1 }} collapsable={false}>
        <DragReorderProvider api={drag.api}>
          <FlatList
            {...drag.listProps}
            data={list}
            keyExtractor={(i) => i.shortcode}
            refreshControl={<RefreshControl refreshing={shared.loading} onRefresh={() => void shared.refresh()} tintColor={theme.colors.accentText} />}
            ListEmptyComponent={
              <Text style={s.empty}>
                {shared.loading
                  ? "Loading…"
                  : shared.stale
                    ? "Notes shared with you show here once you're online."
                    : tagFilter
                      ? "No shared notes with this tag."
                      : tab === "saved"
                        ? "No saved links. Notes you save from a share link on the website show here."
                        : hidden > 0 && !showHidden
                          ? "Everything shared with you is hidden. Tap Show hidden to see it."
                          : "Nothing shared with you yet. When someone shares a note with you, it shows here."}
              </Text>
            }
            renderItem={({ item }) => {
              const tags = (item.tagIds ?? []).map((id) => notes.allTags.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t);
              const on = shared.active === item.shortcode;
              return (
                <DragRow id={item.shortcode}>
                  <Pressable
                    onPress={() => onOpen(item.shortcode)}
                    onLongPress={manual ? undefined : () => setMenuItem(item)}
                    style={({ pressed }) => [s.row, on && s.rowOn, item.hidden && s.rowHidden, pressed && { opacity: 0.7 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.title || "Untitled"}, shared by ${item.owner ?? "someone"}${item.pinned ? ", pinned" : ""}${item.hidden ? ", hidden" : ""}`}
                    accessibilityHint={manual ? "Hold and drag to reorder; hold for pin and hide" : "Long press to pin or hide"}
                  >
                    <View style={s.rowTop}>
                      {item.pinned ? <IconPin size={14} color={theme.colors.accentText} accessibilityLabel="Pinned" /> : null}
                      <Text style={s.title} numberOfLines={1}>
                        {item.title || "Untitled"}
                      </Text>
                    </View>
                    <Text style={s.meta} numberOfLines={1}>
                      {item.owner && item.owner !== "Anonymous" ? `@${item.owner}` : "Anonymous"}
                      {item.updatedAt ? ` · ${formatWhen(Date.parse(item.updatedAt))}` : ""}
                    </Text>
                    {tags.length ? (
                      <View style={s.rowTags}>
                        {tags.slice(0, 3).map((t) => (
                          <TagChip key={t.id} tag={t} />
                        ))}
                      </View>
                    ) : null}
                  </Pressable>
                </DragRow>
              );
            }}
          />
        </DragReorderProvider>
      </View>

      <BottomSheet visible={sortOpen} onClose={() => setSortOpen(false)} accessibilityLabel="Sort shared notes">
        <Text style={s.sheetTitle}>Sort</Text>
        {SHARED_SORTS.map((v) => (
          <Pressable key={v} onPress={() => setSort(v)} style={s.sheetItem} accessibilityRole="radio" accessibilityState={{ selected: sort === v }}>
            <Text style={s.sheetText}>{SHARED_SORT_LABELS[v]}</Text>
            {sort === v ? <IconCheck size={18} color={theme.colors.accentText} /> : null}
          </Pressable>
        ))}
        <Text style={s.sheetHint}>Pinned notes stay at the top. In Manual, hold a note and drag it.</Text>
      </BottomSheet>

      <BottomSheet visible={!!menuItem} onClose={() => setMenuItem(null)} accessibilityLabel="Shared note actions">
        {menuItem ? (
          <>
            <Text style={s.sheetTitle} numberOfLines={1}>
              {menuItem.title || "Untitled"}
            </Text>
            <Pressable onPress={() => void act(shared.setPinned(menuItem, !menuItem.pinned))} style={s.sheetItem} accessibilityRole="button">
              <IconPin size={20} color={theme.colors.ink3} strokeWidth={1.8} />
              <Text style={s.sheetText}>{menuItem.pinned ? "Unpin" : "Pin"}</Text>
            </Pressable>
            {menuItem.source === "granted" ? (
              <Pressable onPress={() => void act(shared.setHidden(menuItem, !menuItem.hidden))} style={s.sheetItem} accessibilityRole="button">
                {menuItem.hidden ? <IconEye size={20} color={theme.colors.ink3} strokeWidth={1.8} /> : <IconEyeOff size={20} color={theme.colors.ink3} strokeWidth={1.8} />}
                <Text style={s.sheetText}>{menuItem.hidden ? "Unhide" : "Hide"}</Text>
              </Pressable>
            ) : null}
            <Text style={s.sheetHint}>Only you see this. It doesn't change the note for anyone else.</Text>
          </>
        ) : null}
      </BottomSheet>
    </View>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    panel: { flex: 1, backgroundColor: colors.panel },
    head: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm },
    heading: { flex: 1, color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    sortBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.sm, paddingVertical: 6, borderRadius: radius.sm, backgroundColor: colors.raisedSoft },
    sortText: { color: colors.ink3, fontSize: type.label, fontWeight: "600" },
    tabs: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.lg, paddingBottom: space.sm },
    tab: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.sm, paddingVertical: 6, borderRadius: radius.sm },
    tabOn: { backgroundColor: colors.accentTint },
    tabText: { color: colors.ink4, fontSize: type.label, fontWeight: "600" },
    tabTextOn: { color: colors.accentText },
    tabCount: { color: colors.accentText, fontSize: type.meta },
    chip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.sm, paddingVertical: 5, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline },
    chipOn: { backgroundColor: colors.accentTint, borderColor: colors.accentTint },
    chipText: { color: colors.ink3, fontSize: type.meta },
    chipTextOn: { color: colors.accentText },
    tags: { gap: space.xs, paddingHorizontal: space.lg, paddingBottom: space.sm },
    stale: { color: colors.ink4, fontSize: type.meta, paddingHorizontal: space.lg, paddingBottom: space.sm },
    empty: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, marginHorizontal: space.xl, fontSize: type.meta, lineHeight: 19 },
    row: { paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline, backgroundColor: colors.panel },
    rowOn: { backgroundColor: colors.accentTint },
    rowHidden: { opacity: 0.5 },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.xs },
    title: { flex: 1, color: colors.ink, fontSize: type.body, fontWeight: "600" },
    meta: { color: colors.ink4, fontSize: type.meta, marginTop: 2 },
    rowTags: { flexDirection: "row", gap: space.xs, marginTop: space.xs },
    sheetTitle: { color: colors.ink, fontSize: type.title, fontWeight: "700", marginBottom: space.sm },
    sheetItem: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, justifyContent: "space-between" },
    sheetText: { flex: 1, color: colors.ink, fontSize: type.body },
    sheetHint: { color: colors.ink4, fontSize: type.meta, marginTop: space.sm },
  });
