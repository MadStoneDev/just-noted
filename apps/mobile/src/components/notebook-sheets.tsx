// Notebook sheets: + New Notebook (name, colour, private, optional parent) and
// a notebook's actions (rename, colour, private/public, move under… / to the
// top level, delete). Changes go through /api/v1 with the web's rules
// (notes-provider createNotebook / updateNotebook / deleteNotebook): they need
// a connection, and a Draft account at its cap is refused by the server.
import {
  goalProgress,
  isPrivateNotebook,
  parseWordGoal,
  wordsIn,
  NOTEBOOK_COVER_COLOURS,
  notebookDotColour,
  type Notebook,
  type NotebookColour,
} from "@justnoted/core";
import {
  IconArrowBackUp,
  IconCheck,
  IconEdit,
  IconFolderSymlink,
  IconLock,
  IconLockOpen,
  IconPalette,
  IconTarget,
  IconTrash,
} from "@/components/icons";
import { CoverPicker } from "@/components/cover-picker";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { Swatches } from "@/components/swatches";
import { NOTEBOOK_NAME_MAX } from "@/lib/notes";
import { atNotebookCap, nestOptions, notebookCapLabel, parentChoices } from "@/lib/notebook-rules";
import { useNotes, type NotebookResult } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";

// The web's notebook colours (core NOTEBOOK_COVER_COLOURS, the cover picker's
// swatches, same order). Stored as a flat colour cover, as the web does.
const PRESET_HEX = NOTEBOOK_COVER_COLOURS.map((c) => c.hex);
const colourName = (hex: string) => NOTEBOOK_COVER_COLOURS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.name ?? `Colour ${hex}`;
/** The presets, plus a notebook's own colour from the web if it isn't one of them (so it shows, selected). */
export function colourChoices(current: string | null): string[] {
  if (!current || PRESET_HEX.some((h) => h.toLowerCase() === current.toLowerCase())) return PRESET_HEX;
  return [...PRESET_HEX, current];
}
const sameHex = (a: string | null, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

/** A refused change: the plan's cap gets its own title; the server's message either way. */
export function alertNotebookError(title: string, res: Extract<NotebookResult, { ok: false }>) {
  if (res.limit) showAlert("Notebook limit reached", res.error);
  else showAlert(title, res.error);
}

export function NewNotebookSheet({ visible, onClose, showPrivate }: { visible: boolean; onClose: () => void; showPrivate: boolean }) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [name, setName] = useState("");
  const [colour, setColour] = useState<string>(PRESET_HEX[6]);
  const [isPrivate, setIsPrivate] = useState(false);
  const [parentId, setParentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName("");
    setColour("violet");
    setIsPrivate(false);
    setParentId(null);
  }, [visible]);

  const parents = parentChoices(notes.notebooks, { showPrivate });
  const cap = notebookCapLabel(notes.plan, notes.notebooks.length);
  const full = atNotebookCap(notes.plan, notes.notebooks.length);

  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    const res = await notes.createNotebook({ name: n, coverType: "color", coverValue: colour, isPrivate, parentId });
    setBusy(false);
    if (!res.ok) {
      alertNotebookError("Couldn't create the notebook", res);
      return;
    }
    onClose();
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel="New notebook" maxHeight="90%">
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Text style={s.title} accessibilityRole="header">
            New notebook
          </Text>
          {cap ? <Text style={[s.hint, full && s.warn]}>{full ? `${cap}: your plan's limit.` : cap}</Text> : null}
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Name"
            placeholderTextColor={theme.colors.ink4}
            style={s.input}
            maxLength={NOTEBOOK_NAME_MAX}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void create()}
            accessibilityLabel="Notebook name"
          />
          <Text style={s.label}>Colour</Text>
          <Swatches values={PRESET_HEX} value={colour} onChange={setColour} colourOf={(h) => h} labelOf={colourName} />
          <View style={s.switchRow}>
            <IconLock size={18} color={theme.colors.ink3} />
            <View style={{ flex: 1 }}>
              <Text style={s.switchLabel}>Private</Text>
              <Text style={s.hint}>Hidden while “show private notebooks” is off.</Text>
            </View>
            <Switch value={isPrivate} onValueChange={setIsPrivate} accessibilityLabel="Private" />
          </View>
          {parents.length > 0 ? (
            <>
              <Text style={s.label}>Inside</Text>
              <View style={s.chips}>
                <Chip on={parentId === null} onPress={() => setParentId(null)} label="Top level" />
                {parents.map((p) => (
                  <Chip key={p.id} on={parentId === p.id} onPress={() => setParentId(p.id)} label={p.name} dot={notebookDotColour(p) ?? theme.colors.accentFill} />
                ))}
              </View>
            </>
          ) : null}
          <View style={s.actions}>
            <Pressable onPress={onClose} accessibilityRole="button" hitSlop={8}>
              <Text style={s.cancel}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => void create()}
              disabled={!name.trim() || busy}
              accessibilityRole="button"
              accessibilityState={{ disabled: !name.trim() || busy }}
              style={[s.primary, (!name.trim() || busy) && s.disabled]}
            >
              {busy ? <ActivityIndicator size="small" color={theme.colors.accentOnFill} /> : <Text style={s.primaryText}>Create</Text>}
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </BottomSheet>
  );
}

type Mode = "menu" | "rename" | "cover" | "goal" | "move";

export function NotebookActionsSheet({
  notebook,
  onClose,
  showPrivate,
  onDeleted,
}: {
  /** Shown while non-null. */
  notebook: Notebook | null;
  onClose: () => void;
  showPrivate: boolean;
  /** After it's deleted (e.g. clear a filter that pointed at it). */
  onDeleted?: (id: string) => void;
}) {
  const notes = useNotes();
  const theme = useTheme();
  const s = styles(theme);
  const [mode, setMode] = useState<Mode>("menu");
  const [name, setName] = useState("");
  const [goalText, setGoalText] = useState("");
  const [busy, setBusy] = useState(false);
  // Keep showing the last notebook while the sheet slides away.
  const [shown, setShown] = useState<Notebook | null>(notebook);
  useEffect(() => {
    if (notebook) {
      setShown(notebook);
      setMode("menu");
      setName(notebook.name);
      setGoalText(notebook.wordGoal ? String(notebook.wordGoal) : "");
    }
  }, [notebook]);

  const nb = notebook ? (notes.notebooks.find((n) => n.id === notebook.id) ?? notebook) : shown;
  if (!nb) return null;
  const priv = isPrivateNotebook(nb);
  const nest = nestOptions(nb, notes.notebooks, { showPrivate });
  const parent = nb.parentId ? notes.notebooks.find((p) => p.id === nb.parentId) : null;

  const update = async (patch: Parameters<typeof notes.updateNotebook>[1]) => {
    setBusy(true);
    const res = await notes.updateNotebook(nb.id, patch);
    setBusy(false);
    if (!res.ok) {
      alertNotebookError("Couldn't change the notebook", res);
      return;
    }
    onClose();
  };

  const confirmDelete = () => {
    const kids = notes.notebooks.filter((c) => c.parentId === nb.id).length;
    showAlert(
      `Delete “${nb.name}”?`,
      `Its notes become loose notes.${kids ? ` Its ${kids === 1 ? "sub-notebook moves" : "sub-notebooks move"} to the top level.` : ""}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setBusy(true);
            const res = await notes.deleteNotebook(nb.id);
            setBusy(false);
            if (!res.ok) {
              alertNotebookError("Couldn't delete the notebook", res);
              return;
            }
            onDeleted?.(nb.id);
            onClose();
          },
        },
      ],
    );
  };

  let body: ReactNode;
  if (mode === "rename") {
    const n = name.trim();
    const ok = !!n && n !== nb.name;
    body = (
      <>
        <TextInput
          value={name}
          onChangeText={setName}
          autoFocus
          maxLength={NOTEBOOK_NAME_MAX}
          style={s.input}
          returnKeyType="done"
          onSubmitEditing={() => ok && void update({ name: n })}
          accessibilityLabel="Notebook name"
        />
        <View style={s.actions}>
          <Pressable onPress={() => setMode("menu")} accessibilityRole="button" hitSlop={8}>
            <Text style={s.cancel}>Back</Text>
          </Pressable>
          <Pressable onPress={() => void update({ name: n })} disabled={!ok || busy} accessibilityRole="button" style={[s.primary, (!ok || busy) && s.disabled]}>
            <Text style={s.primaryText}>Save</Text>
          </Pressable>
        </View>
      </>
    );
  } else if (mode === "cover") {
    body = (
      <>
        <CoverPicker notebook={nb} onDone={onClose} />
        <View style={s.actions}>
          <Pressable onPress={() => setMode("menu")} accessibilityRole="button" hitSlop={8}>
            <Text style={s.cancel}>Back</Text>
          </Pressable>
        </View>
      </>
    );
  } else if (mode === "goal") {
    const parsed = parseWordGoal(goalText);
    const ok = parsed !== null && parsed !== (nb.wordGoal || 0);
    const words = wordsIn([nb.id], notes.notes);
    const progress = goalProgress(words, nb.wordGoal);
    body = (
      <>
        <Text style={s.hint}>
          A target for the words in this notebook&apos;s notes, as on the website. Now: {words.toLocaleString("en-US")} {words === 1 ? "word" : "words"}
          {progress ? ` (${progress.label})` : ""}. Leave it empty for no goal.
        </Text>
        <TextInput
          value={goalText}
          onChangeText={setGoalText}
          autoFocus
          keyboardType="number-pad"
          placeholder="e.g. 50000"
          placeholderTextColor={theme.colors.ink4}
          style={s.input}
          returnKeyType="done"
          onSubmitEditing={() => ok && void update({ wordGoal: parsed! })}
          accessibilityLabel="Word goal"
          testID="word-goal-input"
        />
        {parsed === null ? <Text style={[s.hint, s.warn, { marginTop: theme.space.xs }]}>A whole number of words, up to 10,000,000.</Text> : null}
        <View style={s.actions}>
          <Pressable onPress={() => setMode("menu")} accessibilityRole="button" hitSlop={8}>
            <Text style={s.cancel}>Back</Text>
          </Pressable>
          <Pressable onPress={() => void update({ wordGoal: parsed! })} disabled={!ok || busy} accessibilityRole="button" style={[s.primary, (!ok || busy) && s.disabled]}>
            <Text style={s.primaryText}>Save</Text>
          </Pressable>
        </View>
      </>
    );
  } else if (mode === "move") {
    body = (
      <>
        <ScrollView style={{ maxHeight: 320 }}>
          {nest.targets.map((t) => (
            <Row
              key={t.id}
              label={t.name}
              dot={notebookDotColour(t) ?? theme.colors.accentFill}
              trailing={isPrivateNotebook(t) ? <IconLock size={14} color={theme.colors.ink4} /> : null}
              onPress={() => void update({ parentId: t.id })}
            />
          ))}
        </ScrollView>
        {nest.reason ? <Text style={[s.hint, { marginTop: theme.space.sm }]}>{nest.reason}</Text> : null}
        <View style={s.actions}>
          <Pressable onPress={() => setMode("menu")} accessibilityRole="button" hitSlop={8}>
            <Text style={s.cancel}>Back</Text>
          </Pressable>
        </View>
      </>
    );
  } else {
    body = (
      <>
        <Row icon={<IconEdit size={20} color={theme.colors.ink3} />} label="Rename" onPress={() => setMode("rename")} />
        <Row icon={<IconPalette size={20} color={theme.colors.ink3} />} label="Cover" hint="Colour, gradient, photo or your own" onPress={() => setMode("cover")} />
        <Row
          icon={<IconTarget size={20} color={theme.colors.ink3} />}
          label="Word goal"
          hint={nb.wordGoal ? `${nb.wordGoal.toLocaleString("en-US")} words` : "No goal set"}
          onPress={() => setMode("goal")}
        />
        <Row
          icon={priv ? <IconLockOpen size={20} color={theme.colors.ink3} /> : <IconLock size={20} color={theme.colors.ink3} />}
          label={priv ? "Make public" : "Make private"}
          // The web's "Private notebook" toggle sets the legacy isHidden flag; both count as private (core isPrivateNotebook), so "Make public" clears both.
          onPress={() => void update(priv ? { isPrivate: false, isHidden: false } : { isPrivate: true })}
        />
        <Row
          icon={<IconFolderSymlink size={20} color={theme.colors.ink3} />}
          label="Move under…"
          hint={nest.targets.length === 0 ? nest.reason ?? undefined : undefined}
          disabled={nest.targets.length === 0}
          onPress={() => setMode("move")}
        />
        {nest.canMoveToTop ? (
          <Row icon={<IconArrowBackUp size={20} color={theme.colors.ink3} />} label="Move to top level" onPress={() => void update({ parentId: null })} />
        ) : null}
        <Row icon={<IconTrash size={20} color={theme.colors.dangerStrong} />} label="Delete" danger onPress={confirmDelete} />
      </>
    );
  }

  return (
    <BottomSheet visible={!!notebook} onClose={onClose} accessibilityLabel={`${nb.name} actions`} maxHeight="90%">
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={s.headRow}>
          <View style={[s.dot, { backgroundColor: notebookDotColour(nb) ?? theme.colors.accentFill }]} />
          <Text style={[s.title, { flex: 1, marginBottom: 0 }]} numberOfLines={1} accessibilityRole="header">
            {mode === "rename" ? "Rename" : mode === "cover" ? "Cover" : mode === "goal" ? "Word goal" : mode === "move" ? "Move under…" : nb.name}
          </Text>
          {busy ? <ActivityIndicator size="small" color={theme.colors.accentText} /> : null}
        </View>
        {mode === "menu" && parent ? <Text style={s.hint}>Inside {parent.name}</Text> : null}
        <View style={{ height: theme.space.sm }} />
        {body}
      </KeyboardAvoidingView>
    </BottomSheet>
  );
}

function Chip({ on, onPress, label, dot }: { on: boolean; onPress: () => void; label: string; dot?: string }) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <Pressable onPress={onPress} style={[s.chip, on && s.chipOn]} accessibilityRole="radio" accessibilityState={{ checked: on }}>
      {dot ? <View style={[s.chipDot, { backgroundColor: dot }]} /> : null}
      <Text style={[s.chipText, on && s.chipTextOn]} numberOfLines={1}>
        {label}
      </Text>
      {on ? <IconCheck size={14} color={theme.colors.accentText} /> : null}
    </Pressable>
  );
}

export function Row({
  icon,
  dot,
  label,
  hint,
  trailing,
  onPress,
  danger,
  disabled,
  selected,
}: {
  icon?: ReactNode;
  dot?: string;
  label: string;
  hint?: string;
  trailing?: ReactNode;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  selected?: boolean;
}) {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [s.row, pressed && s.rowPressed, disabled && s.disabled]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, selected: !!selected }}
    >
      {icon}
      {dot ? <View style={[s.dot, { backgroundColor: dot }]} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[s.rowText, danger && { color: theme.colors.dangerStrong }, selected && { color: theme.colors.accentText, fontWeight: "600" }]} numberOfLines={1}>
          {label}
        </Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      {trailing}
      {selected ? <IconCheck size={18} color={theme.colors.accentText} /> : null}
    </Pressable>
  );
}

const styles = ({ colors, space, radius, type }: Theme) =>
  StyleSheet.create({
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600", marginBottom: space.sm },
    headRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
    label: { color: colors.ink3, fontSize: type.label, fontWeight: "600", textTransform: "uppercase", marginTop: space.lg, marginBottom: space.sm },
    hint: { color: colors.ink4, fontSize: type.label, lineHeight: 17 },
    warn: { color: colors.warn },
    input: {
      borderWidth: 1,
      borderColor: colors.borderControl,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      color: colors.ink,
      fontSize: type.body,
      marginTop: space.sm,
    },
    switchRow: { flexDirection: "row", alignItems: "center", gap: space.md, marginTop: space.lg },
    switchLabel: { color: colors.ink, fontSize: type.body },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      maxWidth: "100%",
      paddingHorizontal: space.md,
      paddingVertical: 6,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.borderControl,
    },
    chipOn: { backgroundColor: colors.accentTint, borderColor: colors.accentTintBorder },
    chipDot: { width: 8, height: 8, borderRadius: 2 },
    chipText: { color: colors.ink2, fontSize: type.meta, flexShrink: 1 },
    chipTextOn: { color: colors.accentText, fontWeight: "600" },
    actions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.xl, marginTop: space.lg },
    cancel: { color: colors.ink3, fontSize: type.body },
    primary: { backgroundColor: colors.accentFill, paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.md, minWidth: 84, alignItems: "center" },
    primaryText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
    disabled: { opacity: 0.45 },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.sm },
    rowPressed: { backgroundColor: colors.raisedSoft },
    rowText: { color: colors.ink, fontSize: type.body },
    dot: { width: 10, height: 10, borderRadius: 3 },
  });
