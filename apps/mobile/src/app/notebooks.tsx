// The notebooks grid (milestone d), opened from the grid button at the foot
// of the Notebooks panel. Top level: the notebooks as cards, then the loose
// notes ("Notebooks only / Everything", remembered on this phone). Tapping a
// notebook shows its sub-notebooks and its notes; Back (header or Android)
// returns to the level before, at the same scroll position (every level on
// the way stays mounted, only the top one shows). Tapping a note opens it in
// the editor. The header's stats button opens the level's stats from the
// right: the notebook's (with its sub-notebooks), or at the top level all
// the account's notes. Private notebooks follow the panel's show-private toggle.
import {
  allNotesStats,
  formatWhen,
  goalBarColour,
  goalProgress,
  isPrivateNotebook,
  wordsIn,
  notebookStats,
  notePreview,
  notesCountLabel,
  SHOW_PRIVATE_NOTEBOOKS_KEY,
  type CombinedNote,
  type Notebook,
} from "@justnoted/core";
import { IconChartBar, IconLock, IconPin } from "@/components/icons";
import * as haptics from "@/lib/haptics";
import { router, Stack, usePreventRemove } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { NotebookActionsSheet } from "@/components/notebook-sheets";
import { NotebookCover } from "@/components/notebook-cover";
import { SideSheet } from "@/components/side-sheet";
import { TagChip } from "@/components/tag-picker";
import { chunk, gridLevel, notebookStatsRows, tagsOfNote, type GridNotebook } from "@/lib/notebook-rules";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";

/** Per-device: "notebooks" = Notebooks only; anything else = Everything. */
const GRID_MODE_PREF = "nbGridMode";

export default function NotebooksGridScreen() {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [stack, setStack] = useState<string[]>([]);
  const [everything, setEverything] = useState(() => notes.getPref(GRID_MODE_PREF) !== "notebooks");
  const [showStats, setShowStats] = useState(false);
  const [actionsFor, setActionsFor] = useState<Notebook | null>(null);
  const [leaving, setLeaving] = useState(false);
  const showPrivate = notes.getPref(SHOW_PRIVATE_NOTEBOOKS_KEY) !== "0";

  const pop = () => setStack((st) => st.slice(0, -1));
  // Back (header, Android, iOS swipe) steps out one level before leaving the screen.
  const disablePrevention = usePreventRemove(stack.length > 0 && !leaving, pop);

  // A notebook on the stack that's gone (deleted here or elsewhere, or now
  // hidden as private): step back to the deepest one still there.
  useEffect(() => {
    const visible = (id: string) => {
      const nb = notes.notebooks.find((n) => n.id === id);
      return !!nb && (showPrivate || !isPrivateNotebook(nb));
    };
    setStack((st) => {
      const i = st.findIndex((id) => !visible(id));
      return i === -1 ? st : st.slice(0, i);
    });
  }, [notes.notebooks, showPrivate]);

  const currentId = stack[stack.length - 1] ?? null;
  const current = currentId ? (notes.notebooks.find((n) => n.id === currentId) ?? null) : null;

  const openNote = (n: CombinedNote) => {
    notes.setActiveNoteId(n.id);
    setLeaving(true);
    disablePrevention();
    router.dismissTo("/");
  };

  const setMode = (all: boolean) => {
    haptics.select();
    setEverything(all);
    notes.setPref(GRID_MODE_PREF, all ? "everything" : "notebooks");
  };

  if (!notes.signedIn) {
    return (
      <View style={s.screen}>
        <Stack.Screen options={{ title: "Notebooks" }} />
        <Text style={s.empty}>Sign in to use notebooks.</Text>
      </View>
    );
  }

  const levels: (string | null)[] = [null, ...stack];

  return (
    <View style={s.screen}>
      <Stack.Screen
        options={{
          title: current?.name ?? "Notebooks",
          headerRight: () => (
            <Pressable
              onPress={() => setShowStats(true)}
              hitSlop={8}
              style={s.headBtn}
              accessibilityRole="button"
              accessibilityLabel={current ? `Stats for ${current.name}` : "Stats for all notes"}
            >
              <IconChartBar size={22} color={theme.colors.accentText} strokeWidth={1.8} />
            </Pressable>
          ),
        }}
      />
      {levels.map((id, i) => {
        const top = i === levels.length - 1;
        return (
          <View
            key={id ?? "root"}
            style={[StyleSheet.absoluteFill, !top && s.hidden]}
            pointerEvents={top ? "auto" : "none"}
            importantForAccessibility={top ? "auto" : "no-hide-descendants"}
            accessibilityElementsHidden={!top}
          >
            <Level
              parentId={id}
              everything={everything}
              showPrivate={showPrivate}
              onMode={setMode}
              onOpenNotebook={(nb) => setStack((st) => [...st, nb.id])}
              onNotebookActions={setActionsFor}
              onOpenNote={openNote}
            />
          </View>
        );
      })}
      <NotebookActionsSheet notebook={actionsFor} showPrivate={showPrivate} onClose={() => setActionsFor(null)} />
      <StatsSheet notebook={current} visible={showStats} showPrivate={showPrivate} onClose={() => setShowStats(false)} />
    </View>
  );
}

type Item =
  | { kind: "mode"; key: string }
  | { kind: "banner"; key: string; notebook: Notebook }
  | { kind: "header"; key: string; label: string }
  | { kind: "nbs"; key: string; items: GridNotebook[] }
  | { kind: "notes"; key: string; items: CombinedNote[] }
  | { kind: "empty"; key: string; text: string };

function Level({
  parentId,
  everything,
  showPrivate,
  onMode,
  onOpenNotebook,
  onNotebookActions,
  onOpenNote,
}: {
  parentId: string | null;
  everything: boolean;
  showPrivate: boolean;
  onMode: (everything: boolean) => void;
  onOpenNotebook: (nb: Notebook) => void;
  onNotebookActions: (nb: Notebook) => void;
  onOpenNote: (n: CombinedNote) => void;
}) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [refreshing, setRefreshing] = useState(false);
  const top = parentId === null;

  const items = useMemo(() => {
    const lv = gridLevel(parentId, notes.notebooks, notes.notes, { showPrivate, everything: !top || everything });
    const out: Item[] = [];
    if (top) out.push({ kind: "mode", key: "mode" });
    const self = parentId ? notes.notebooks.find((n) => n.id === parentId) : null;
    if (self) out.push({ kind: "banner", key: "banner", notebook: self });
    if (lv.notebooks.length) {
      if (!top) out.push({ kind: "header", key: "h-nb", label: "Sub-notebooks" });
      chunk(lv.notebooks, 2).forEach((row, i) => out.push({ kind: "nbs", key: `nb-${i}`, items: row }));
    } else if (top) {
      out.push({ kind: "empty", key: "e-nb", text: "No notebooks to show. Make one with + New Notebook in the Notebooks panel." });
    }
    if (!top || everything) {
      out.push({ kind: "header", key: "h-notes", label: top ? "Loose notes" : "Notes" });
      if (lv.notes.length) chunk(lv.notes, 2).forEach((row, i) => out.push({ kind: "notes", key: `n-${i}`, items: row }));
      else out.push({ kind: "empty", key: "e-notes", text: top ? "No loose notes." : "No notes here yet." });
    }
    return out;
  }, [parentId, notes.notebooks, notes.notes, showPrivate, everything, top]);

  return (
    <FlatList
      data={items}
      keyExtractor={(it) => it.key}
      contentContainerStyle={s.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await notes.refresh();
            setRefreshing(false);
          }}
          tintColor={theme.colors.accentText}
        />
      }
      renderItem={({ item }) => {
        if (item.kind === "mode") {
          return (
            <View style={s.segment} accessibilityRole="radiogroup">
              {([false, true] as const).map((all) => {
                const on = everything === all;
                return (
                  <Pressable
                    key={String(all)}
                    onPress={() => onMode(all)}
                    style={[s.segBtn, on && s.segOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                  >
                    <Text style={[s.segText, on && s.segTextOn]}>{all ? "Everything" : "Notebooks only"}</Text>
                  </Pressable>
                );
              })}
            </View>
          );
        }
        if (item.kind === "banner") return <NotebookHeader notebook={item.notebook} />;
        if (item.kind === "header") return <Text style={s.sectionHead}>{item.label}</Text>;
        if (item.kind === "empty") return <Text style={s.empty}>{item.text}</Text>;
        if (item.kind === "nbs") {
          return (
            <View style={s.gridRow}>
              {item.items.map((g) => (
                <NotebookCard key={g.notebook.id} g={g} onPress={() => onOpenNotebook(g.notebook)} onLongPress={() => onNotebookActions(g.notebook)} />
              ))}
              {item.items.length === 1 ? <View style={s.cell} /> : null}
            </View>
          );
        }
        return (
          <View style={s.gridRow}>
            {item.items.map((n) => (
              <NoteCard key={n.id} note={n} onPress={() => onOpenNote(n)} />
            ))}
            {item.items.length === 1 ? <View style={s.cell} /> : null}
          </View>
        );
      }}
    />
  );
}

function NotebookCard({ g, onPress, onLongPress }: { g: GridNotebook; onPress: () => void; onLongPress: () => void }) {
  const theme = useTheme();
  const s = styles(theme);
  const nb = g.notebook;
  const priv = isPrivateNotebook(nb);
  const colour = goalBarColour(nb) ?? theme.colors.accentFill;
  const notes = useNotes();
  // The web's grid: words in the notebook's own notes.
  const words = useMemo(() => wordsIn([nb.id], notes.notes), [nb.id, notes.notes]);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={() => {
        haptics.tap();
        onLongPress();
      }}
      style={({ pressed }) => [s.cell, s.card, pressed && s.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${nb.name}${priv ? ", private" : ""}, ${notesCountLabel(g.count)}${g.subNotebooks ? `, ${g.subNotebooks} sub-notebooks` : ""}`}
      accessibilityHint="Long press for actions"
    >
      <NotebookCover notebook={nb} style={s.cover}>
        {priv ? (
          <View style={s.lockBadge}>
            <IconLock size={14} color="#FFFFFF" />
          </View>
        ) : null}
      </NotebookCover>
      <View style={s.cardBody}>
        <Text style={s.cardTitle} numberOfLines={2}>
          {nb.name}
        </Text>
        <Text style={s.meta}>
          {notesCountLabel(g.count)} · {words.toLocaleString("en-US")}w
        </Text>
        {g.subNotebooks ? <Text style={s.meta}>{g.subNotebooks === 1 ? "1 sub-notebook" : `${g.subNotebooks} sub-notebooks`}</Text> : null}
        <GoalBar words={words} notebook={nb} colour={colour} short />
      </View>
    </Pressable>
  );
}

/** Progress towards a notebook's word goal, as on the web ("no goal set" when there's none). */
function GoalBar({ words, notebook, colour, short }: { words: number; notebook: Notebook; colour: string; short?: boolean }) {
  const theme = useTheme();
  const s = styles(theme);
  const p = goalProgress(words, notebook.wordGoal);
  if (!p) return <Text style={s.meta}>no goal set</Text>;
  return (
    <View style={s.goalRow} accessible accessibilityLabel={`Word goal: ${p.label}`}>
      <View style={s.goalTrack}>
        <View style={[s.goalFill, { width: `${p.pct}%`, backgroundColor: colour }]} />
      </View>
      <Text style={s.meta}>{short ? `${p.pct}%` : p.label}</Text>
    </View>
  );
}

/** The open notebook's banner: its cover, words (with its sub-notebooks, as the web) and goal. */
function NotebookHeader({ notebook }: { notebook: Notebook }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const ids = [notebook.id, ...notes.notebooks.filter((n) => n.parentId === notebook.id).map((n) => n.id)];
  const words = wordsIn(ids, notes.notes);
  return (
    <View style={s.nbHeader}>
      <NotebookCover notebook={notebook} style={s.nbHeaderCover} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.meta}>{words.toLocaleString("en-US")} words</Text>
        <GoalBar words={words} notebook={notebook} colour={goalBarColour(notebook) ?? theme.colors.accentFill} />
      </View>
    </View>
  );
}

function NoteCard({ note, onPress }: { note: CombinedNote; onPress: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const tags = tagsOfNote(note.id, notes.noteTags, notes.tags);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.cell, s.card, s.noteCard, pressed && s.pressed]} accessibilityRole="button">
      <View style={s.noteTop}>
        {note.isPinned ? <IconPin size={13} color={theme.colors.accentText} accessibilityLabel="Pinned" /> : null}
        <Text style={s.cardTitle} numberOfLines={2}>
          {note.title || "Untitled"}
        </Text>
      </View>
      <Text style={s.preview} numberOfLines={4}>
        {notePreview(note.content, { format: note.contentFormat, maxLength: 200 }) || " "}
      </Text>
      {tags.length ? (
        <View style={s.tags}>
          {tags.slice(0, 3).map((t) => (
            <TagChip key={t.id} tag={t} />
          ))}
        </View>
      ) : null}
      <Text style={s.meta}>{formatWhen(note.updatedAt)}</Text>
    </Pressable>
  );
}

function StatsSheet({ notebook, visible, showPrivate, onClose }: { notebook: Notebook | null; visible: boolean; showPrivate: boolean; onClose: () => void }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const rows = useMemo(() => {
    if (!visible) return [];
    const now = Date.now();
    if (!notebook) return notebookStatsRows(allNotesStats(notes.notes, notes.notebooks, { now, showPrivate }), now, { topLevel: true });
    return notebookStatsRows(notebookStats(notebook, notes.notes, notes.notebooks, { now, showPrivate }), now);
  }, [notebook, visible, notes.notes, notes.notebooks, showPrivate]);
  return (
    <SideSheet visible={visible} onClose={onClose} accessibilityLabel={notebook ? "Notebook stats" : "All notes stats"}>
      <Text style={s.statsTitle} numberOfLines={2} accessibilityRole="header">
        {notebook?.name ?? "All notes"}
      </Text>
      <Text style={s.meta}>{notebook ? "Including its sub-notebooks" : "Every note in your account, not in Trash"}</Text>
      <ScrollView style={{ marginTop: theme.space.md }}>
        {rows.map((r) => (
          <View key={r.label} style={s.statRow} accessible accessibilityLabel={`${r.label}: ${r.value}`}>
            <Text style={s.statLabel}>{r.label}</Text>
            <Text style={s.statValue}>{r.value}</Text>
          </View>
        ))}
      </ScrollView>
    </SideSheet>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    hidden: { opacity: 0 },
    content: { padding: space.md, paddingBottom: space.xxl },
    headBtn: { padding: space.xs },
    segment: { flexDirection: "row", alignSelf: "center", backgroundColor: colors.raisedSoft, borderRadius: radius.md, padding: 3, marginBottom: space.md },
    segBtn: { paddingHorizontal: space.lg, paddingVertical: 6, borderRadius: radius.sm },
    segOn: { backgroundColor: colors.raised },
    segText: { color: colors.ink3, fontSize: type.meta, fontWeight: "600" },
    segTextOn: { color: colors.ink },
    sectionHead: { color: colors.ink3, fontSize: type.label, fontWeight: "700", textTransform: "uppercase", marginTop: space.md, marginBottom: space.sm, marginLeft: space.xs },
    empty: { color: colors.ink4, fontSize: type.meta, textAlign: "center", marginVertical: space.lg, marginHorizontal: space.lg, lineHeight: 19 },
    gridRow: { flexDirection: "row", gap: space.md, marginBottom: space.md },
    cell: { flex: 1 },
    card: {
      backgroundColor: colors.raised,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      overflow: "hidden",
    },
    pressed: { opacity: 0.8 },
    cover: { aspectRatio: 4 / 3, alignItems: "flex-end", padding: space.sm },
    goalRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
    goalTrack: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.hairline, overflow: "hidden" },
    goalFill: { height: "100%", borderRadius: 2 },
    nbHeader: { flexDirection: "row", alignItems: "center", gap: space.md, marginBottom: space.md, paddingHorizontal: space.xs },
    nbHeaderCover: { width: 72, height: 72, borderRadius: radius.md },
    lockBadge: { backgroundColor: "rgba(0,0,0,0.3)", borderRadius: 10, padding: 3 },
    cardBody: { padding: space.md, gap: 2 },
    cardTitle: { flexShrink: 1, color: colors.ink, fontSize: type.body, fontWeight: "600" },
    meta: { color: colors.ink4, fontSize: type.label },
    noteCard: { padding: space.md, gap: space.xs, minHeight: 120 },
    noteTop: { flexDirection: "row", alignItems: "center", gap: space.xs },
    preview: { flex: 1, color: colors.ink3, fontSize: type.meta, lineHeight: 18 },
    tags: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
    statsTitle: { color: colors.ink, fontSize: type.heading, fontWeight: "700" },
    statRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
    statLabel: { color: colors.ink3, fontSize: type.body },
    statValue: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
  });
