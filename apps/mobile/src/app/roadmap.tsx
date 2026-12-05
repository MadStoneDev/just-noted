// Roadmap (PLAN.md milestone d): the web's phone layout. Four lists (Under
// review, Planned, In progress, Shipped) as full-width pages you swipe
// between, with a tab bar above showing each list's name and count. Items are
// read from roadmap_items under RLS (published only); votes and suggestions go
// through /api/v1/roadmap (signed in only; guests see the counts). The last
// loaded board is kept per account (or guest) for reading offline.
import { formatWhen, panelIndexAt } from "@justnoted/core";
import * as haptics from "@/lib/haptics";
import { router, Stack } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, RefreshControl, StyleSheet, Text, TextInput, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { IconChevronUp, IconPlus } from "@/components/icons";
import { useAuth } from "@/lib/auth";
import {
  boardFromRows,
  canSendSuggestion,
  initialRoadmapTab,
  parseBoard,
  ROADMAP_ITEM_COLUMNS,
  ROADMAP_LISTS,
  ROADMAP_PREFERRED_LIST,
  roadmapCacheKey,
  roadmapLists,
  serializeBoard,
  SUGGESTION_BODY_MAX,
  SUGGESTION_TITLE_MAX,
  voteReducer,
  type RoadmapItem,
  type RoadmapList,
  type VoteAction,
  type VoteState,
} from "@/lib/roadmap";
import { accountClient, publicClient } from "@/lib/supabase";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import { useTheme, type Theme } from "@/theme";
import { showAlert } from "@/components/dialog";
import { useKeyboardLift } from "@/components/keyboard-lift";
import Animated from "react-native-reanimated";

const SHIPPED_DOT = "#3DA35D"; // the web's shipped dot

export default function Roadmap() {
  const theme = useTheme();
  const s = styles(theme);
  const { activeId } = useAuth();
  const notes = useNotes();
  const { width } = useWindowDimensions();
  const signedIn = !!activeId;
  const offline = !notes.online;

  // ── Board state: the cached board first, then the server's ──────────────────
  const initialCache = useMemo(() => parseBoard(notes.getSpaceMeta(activeId, roadmapCacheKey(activeId))), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [state, setState] = useState<VoteState>({ items: initialCache?.items ?? [], pending: {} });
  const stateRef = useRef(state);
  const apply = useCallback((action: VoteAction) => {
    const next = voteReducer(stateRef.current, action);
    stateRef.current = next;
    setState(next);
    return next;
  }, []);
  /** Whose board is showing (an account switch underneath changes it). */
  const ownerRef = useRef(activeId);
  const [hasBoard, setHasBoard] = useState(!!initialCache);
  const [savedAt, setSavedAt] = useState<number | null>(initialCache?.savedAt ?? null);
  const [live, setLive] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const persist = useCallback(
    (items: RoadmapItem[], at: number) => notes.setSpaceMeta(ownerRef.current, roadmapCacheKey(ownerRef.current), serializeBoard(items, at)),
    [notes],
  );

  const load = useCallback(async () => {
    const id = ownerRef.current;
    try {
      const client = id ? accountClient(id) : publicClient();
      const [rows, votes] = await Promise.all([
        client.from("roadmap_items").select(ROADMAP_ITEM_COLUMNS).eq("is_public", true).order("sort_order", { ascending: true }),
        id ? accountApi(id).roadmap.votes() : Promise.resolve(null),
      ]);
      if (ownerRef.current !== id) return;
      if (rows.error || !rows.data) throw new Error(rows.error?.message ?? "no data");
      const items = boardFromRows(rows.data as Omit<RoadmapItem, "voted">[], votes?.ok ? votes.itemIds : null, stateRef.current.items);
      const next = apply({ type: "loaded", items });
      const at = Date.now();
      persist(next.items, at);
      setSavedAt(at);
      setHasBoard(true);
      setLive(true);
      setFailed(false);
    } catch {
      if (ownerRef.current === id) setFailed(true);
    }
  }, [apply, persist]);

  // First load, and again after an account switch underneath (its own cached board first).
  useEffect(() => {
    if (ownerRef.current !== activeId) {
      ownerRef.current = activeId;
      const cache = parseBoard(notes.getSpaceMeta(activeId, roadmapCacheKey(activeId)));
      apply({ type: "reset", items: cache?.items ?? [] });
      setHasBoard(!!cache);
      setSavedAt(cache?.savedAt ?? null);
      setLive(false);
    }
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // Back online after a failed load: try again.
  useEffect(() => {
    if (!offline && failed) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const lists = useMemo(() => roadmapLists(state.items), [state.items]);
  const readOnly = offline || (failed && !live);

  // ── Votes (signed in only) ───────────────────────────────────────────────────
  const promptSignIn = useCallback(() => {
    showAlert("Sign in to vote", "Voting and suggestions need a JustNoted account.", [
      { text: "Not now", style: "cancel" },
      { text: "Sign in", onPress: () => router.push("/sign-in") },
    ]);
  }, []);

  const vote = useCallback(
    async (it: RoadmapItem) => {
      const id = ownerRef.current;
      if (!id) return promptSignIn();
      if (readOnly) {
        showAlert("You're offline", "The roadmap is read-only until you're back online.");
        return;
      }
      if (stateRef.current.pending[it.id]) return;
      haptics.tap();
      apply({ type: "toggle", id: it.id });
      const r = await accountApi(id).roadmap.vote(it.id);
      if (ownerRef.current !== id) return;
      if (r.ok) {
        const next = apply({ type: "settled", id: it.id, voted: r.voted, count: r.count });
        persist(next.items, savedAt ?? Date.now());
        return;
      }
      apply({ type: "failed", id: it.id });
      showAlert(
        "Couldn't record your vote",
        r.status === 401
          ? "Sign in again to vote."
          : r.status === 404
            ? "This item is no longer on the board. Pull down to refresh."
            : r.status === 0
              ? "Check your connection and try again."
              : "Please try again.",
      );
    },
    [apply, persist, promptSignIn, readOnly, savedAt],
  );

  // ── Pager ↔ tabs ─────────────────────────────────────────────────────────────
  const pagerRef = useRef<FlatList<RoadmapList>>(null);
  const [active, setActive] = useState(() => (initialCache ? initialRoadmapTab(roadmapLists(initialCache.items)) : ROADMAP_PREFERRED_LIST));
  const activeRef = useRef(active);
  activeRef.current = active;
  const initialIndex = useRef(active).current;
  // A tab tap scrolls through the lists in between: ignore those positions so
  // the active tab doesn't flicker across them.
  const seeking = useRef<number | null>(null);
  // Once you pick a list, the board arriving must not move you.
  const userMoved = useRef(false);
  const initialised = useRef(!!initialCache);

  const scrollTo = useCallback(
    (idx: number, animated: boolean) => pagerRef.current?.scrollToOffset({ offset: idx * width, animated }),
    [width],
  );

  // Open on In progress, or the first list with items, once the board is known.
  useEffect(() => {
    if (!hasBoard || initialised.current) return;
    initialised.current = true;
    if (userMoved.current) return;
    const idx = initialRoadmapTab(lists);
    setActive(idx);
    scrollTo(idx, false);
  }, [hasBoard, lists, scrollTo]);

  // Rotation: keep the active list in view at the new width.
  useEffect(() => {
    seeking.current = null;
    scrollTo(activeRef.current, false);
  }, [width, scrollTo]);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const idx = panelIndexAt(e.nativeEvent.contentOffset.x, width, ROADMAP_LISTS.length);
      if (seeking.current !== null) {
        if (idx !== seeking.current) return;
        seeking.current = null;
      }
      if (idx !== activeRef.current) {
        userMoved.current = true;
        setActive(idx);
      }
    },
    [width],
  );

  const selectTab = useCallback(
    (idx: number) => {
      userMoved.current = true;
      if (idx === activeRef.current) return;
      setActive(idx);
      seeking.current = idx;
      scrollTo(idx, true);
    },
    [scrollTo],
  );

  // ── Suggest ──────────────────────────────────────────────────────────────────
  const [suggesting, setSuggesting] = useState(false);

  const renderItem = (it: RoadmapItem) => (
    <View key={it.id} style={s.card}>
      <View style={s.cardMain}>
        <View style={s.cardHead}>
          <Text style={s.cardTitle}>{it.title}</Text>
          <CategoryBadge category={it.category} />
        </View>
        {it.body ? <Text style={s.cardBody}>{it.body}</Text> : null}
      </View>
      <Pressable
        onPress={() => void vote(it)}
        accessibilityRole="button"
        accessibilityLabel={
          signedIn ? `${it.voted ? "Remove vote" : "Upvote"}, ${it.vote_count} votes` : `${it.vote_count} votes. Sign in to vote`
        }
        accessibilityState={{ selected: it.voted, disabled: readOnly && signedIn }}
        hitSlop={6}
        style={({ pressed }) => [s.vote, it.voted && s.voteOn, pressed && s.votePressed, readOnly && signedIn && s.voteReadOnly]}
      >
        <IconChevronUp size={16} strokeWidth={2} color={it.voted ? theme.colors.accentText : theme.colors.ink4} />
        <Text style={[s.voteCount, it.voted && s.voteCountOn]}>{it.vote_count}</Text>
      </Pressable>
    </View>
  );

  const renderPage = ({ item: list }: { item: RoadmapList }) => (
    <FlatList
      style={{ width }}
      contentContainerStyle={s.page}
      data={hasBoard ? list.items : []}
      keyExtractor={(it) => it.id}
      renderItem={({ item }) => renderItem(item)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.accentText} />}
      ListEmptyComponent={
        hasBoard ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>Nothing here yet.</Text>
          </View>
        ) : failed ? (
          <Text style={s.msg}>{offline ? "You're offline. The roadmap shows here once it has loaded." : "Couldn't load the roadmap. Pull down to try again."}</Text>
        ) : (
          <ActivityIndicator style={{ marginTop: 32 }} color={theme.colors.accentText} />
        )
      }
    />
  );

  const dot = (status: string) =>
    status === "shipped" ? SHIPPED_DOT : status === "in_progress" ? theme.colors.accentFill : status === "planned" ? theme.colors.ink5 : theme.colors.ink6;

  return (
    <View style={s.screen}>
      <Stack.Screen
        options={{
          headerRight: signedIn
            ? () => (
                <Pressable
                  onPress={() => (readOnly ? showAlert("You're offline", "Suggest a feature once you're back online.") : setSuggesting(true))}
                  accessibilityRole="button"
                  accessibilityLabel="Suggest a feature"
                  hitSlop={8}
                  style={s.suggestBtn}
                >
                  <IconPlus size={18} color={theme.colors.accentText} strokeWidth={2} />
                  <Text style={s.suggestText}>Suggest</Text>
                </Pressable>
              )
            : undefined,
        }}
      />

      {/* Tab bar: all four lists, one tap away. */}
      <View style={s.tabs} accessibilityRole="tablist">
        {lists.map((l, i) => {
          const selected = i === active;
          return (
            <Pressable
              key={l.status}
              onPress={() => selectTab(i)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={`${l.label}, ${hasBoard ? l.count : "loading"}`}
              style={s.tab}
            >
              <Text style={[s.tabLabel, selected && s.tabLabelOn]} numberOfLines={1}>
                {l.label}
              </Text>
              <View style={s.tabCountRow}>
                <View style={[s.tabDot, { backgroundColor: dot(l.status) }]} />
                <Text style={s.tabCount}>{hasBoard ? l.count : " "}</Text>
              </View>
              <View style={[s.tabLine, selected && s.tabLineOn]} />
            </Pressable>
          );
        })}
      </View>

      {readOnly && hasBoard ? (
        <Text style={s.notice}>
          {offline ? "Offline" : "Couldn't refresh"}: showing the board{savedAt ? ` from ${formatWhen(savedAt)}` : ""}. Voting is off until it loads again.
        </Text>
      ) : null}
      {!signedIn ? (
        <Pressable onPress={() => router.push("/sign-in")} accessibilityRole="button" style={s.guest}>
          <Text style={s.guestText}>Sign in to vote and suggest features.</Text>
          <Text style={s.guestLink}>Sign in</Text>
        </Pressable>
      ) : null}

      <FlatList
        ref={pagerRef}
        style={s.pager}
        data={lists}
        keyExtractor={(l) => l.status}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={initialIndex}
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        onScroll={onScroll}
        onScrollBeginDrag={() => (seeking.current = null)}
        scrollEventThrottle={16}
        renderItem={renderPage}
        extraData={[state, refreshing, failed, hasBoard, readOnly, signedIn, width]}
        nestedScrollEnabled
      />

      <SuggestSheet
        visible={suggesting}
        accountId={activeId}
        onClose={() => setSuggesting(false)}
        onSent={() => {
          setSuggesting(false);
          showAlert(
            "Thanks for the suggestion",
            "It's been sent for review. It stays hidden until it's approved, then it shows up under Under review for everyone to vote on.",
          );
        }}
      />
    </View>
  );
}

function CategoryBadge({ category }: { category: string | null }) {
  const theme = useTheme();
  const s = styles(theme);
  if (category !== "fix" && category !== "feature") return null;
  const fix = category === "fix";
  return (
    <View style={[s.badge, fix ? s.badgeFix : s.badgeFeature]}>
      <Text style={[s.badgeText, { color: fix ? theme.colors.warn : theme.colors.accentText }]}>{fix ? "Fix" : "Feature"}</Text>
    </View>
  );
}

function SuggestSheet({
  visible,
  accountId,
  onClose,
  onSent,
}: {
  visible: boolean;
  accountId: string | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const theme = useTheme();
  const lift = useKeyboardLift(theme.space.xl);
  const s = styles(theme);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<"fix" | "feature" | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setTitle("");
    setBody("");
    setCategory(null);
    setError(null);
  }, [visible]);

  const ready = canSendSuggestion(title, category) && !sending;
  const send = async () => {
    if (!ready || !accountId || !category) return;
    setSending(true);
    setError(null);
    const r = await accountApi(accountId).roadmap.suggest({ title, body, category });
    setSending(false);
    if (r.ok) onSent();
    else setError(r.status === 0 ? "Couldn't send. Check your connection and try again." : r.error || "Couldn't send. Please try again.");
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Animated.View style={[s.scrim, lift]}>
        <View style={s.sheet}>
          <Text style={s.sheetTitle}>Suggest a fix or feature</Text>
          <View style={s.segment}>
            {(["fix", "feature"] as const).map((c) => (
              <Pressable
                key={c}
                onPress={() => setCategory(c)}
                accessibilityRole="radio"
                accessibilityState={{ selected: category === c }}
                style={[s.segmentBtn, category === c && s.segmentBtnOn]}
              >
                <Text style={[s.segmentText, category === c && s.segmentTextOn]}>{c === "fix" ? "A fix" : "New feature"}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="What would you like to see?"
            placeholderTextColor={theme.colors.ink4}
            maxLength={SUGGESTION_TITLE_MAX}
            autoFocus
            style={s.input}
            accessibilityLabel="Title"
            returnKeyType="next"
          />
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder="Add any detail (optional)"
            placeholderTextColor={theme.colors.ink4}
            maxLength={SUGGESTION_BODY_MAX}
            multiline
            style={[s.input, s.inputBody]}
            accessibilityLabel="Details"
            textAlignVertical="top"
          />
          {error ? <Text style={s.sheetError}>{error}</Text> : null}
          <Text style={s.sheetNote}>Suggestions are reviewed before they appear on the board.</Text>
          <View style={s.sheetActions}>
            <Pressable onPress={onClose} accessibilityRole="button" hitSlop={8}>
              <Text style={s.cancel}>Cancel</Text>
            </Pressable>
            <Pressable onPress={() => void send()} disabled={!ready} accessibilityRole="button" accessibilityState={{ disabled: !ready }} hitSlop={8}>
              <Text style={[s.ok, !ready && s.okDisabled]}>{sending ? "Sending…" : "Send suggestion"}</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    tabs: {
      flexDirection: "row",
      paddingHorizontal: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
      backgroundColor: colors.canvas,
    },
    tab: { flex: 1, minWidth: 0, height: 52, alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: 2 },
    tabLabel: { color: colors.ink5, fontSize: type.label, fontWeight: "500" },
    tabLabelOn: { color: colors.ink },
    tabCountRow: { flexDirection: "row", alignItems: "center", gap: 4 },
    tabDot: { width: 6, height: 6, borderRadius: 3 },
    tabCount: { color: colors.ink5, fontSize: type.meta },
    tabLine: { position: "absolute", bottom: 0, left: space.sm, right: space.sm, height: 2, borderRadius: 1, backgroundColor: "transparent" },
    tabLineOn: { backgroundColor: colors.accentFill },
    notice: { color: colors.ink3, backgroundColor: colors.raisedSoft, paddingHorizontal: space.lg, paddingVertical: space.sm, fontSize: type.meta },
    guest: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      backgroundColor: colors.accentTint,
    },
    guestText: { flex: 1, color: colors.ink2, fontSize: type.meta },
    guestLink: { color: colors.accentText, fontSize: type.meta, fontWeight: "600" },
    pager: { flex: 1 },
    page: { padding: space.lg, paddingBottom: space.xxl, gap: space.sm },
    card: {
      flexDirection: "row",
      gap: space.md,
      padding: space.md,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      backgroundColor: colors.raised,
    },
    cardMain: { flex: 1, minWidth: 0 },
    cardHead: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
    cardTitle: { flexShrink: 1, color: colors.ink, fontSize: type.body, fontWeight: "500" },
    cardBody: { color: colors.ink4, fontSize: type.meta, lineHeight: 19, marginTop: space.xs },
    badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, borderWidth: 1, marginTop: 1 },
    badgeFix: { backgroundColor: colors.warnTint, borderColor: colors.warnTint },
    badgeFeature: { backgroundColor: colors.accentTint, borderColor: colors.accentTintBorder },
    badgeText: { fontSize: type.label, fontWeight: "500" },
    vote: {
      alignSelf: "flex-start",
      width: 44,
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.borderControl,
    },
    voteOn: { borderColor: colors.accentFill, backgroundColor: colors.accentTint },
    votePressed: { backgroundColor: colors.hairline },
    voteReadOnly: { opacity: 0.6 },
    voteCount: { color: colors.ink4, fontSize: type.meta, fontWeight: "600" },
    voteCountOn: { color: colors.accentText },
    empty: { borderWidth: 1, borderStyle: "dashed", borderColor: colors.hairline, borderRadius: radius.md, padding: space.lg },
    emptyText: { color: colors.ink5, fontSize: type.meta },
    msg: { color: colors.ink4, textAlign: "center", marginTop: space.xxl, marginHorizontal: space.xl, fontSize: type.body },
    suggestBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.xs },
    suggestText: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", padding: space.xl },
    sheet: { backgroundColor: colors.raised, borderRadius: radius.lg, padding: space.lg, gap: space.md },
    sheetTitle: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    segment: { flexDirection: "row", gap: space.sm },
    segmentBtn: {
      flex: 1,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.borderControl,
    },
    segmentBtnOn: { borderColor: colors.accentFill, backgroundColor: colors.accentTint },
    segmentText: { color: colors.ink3, fontSize: type.meta, fontWeight: "500" },
    segmentTextOn: { color: colors.accentText },
    input: {
      borderWidth: 1,
      borderColor: colors.borderControl,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      color: colors.ink,
      fontSize: type.body,
    },
    inputBody: { minHeight: 96, maxHeight: 200 },
    sheetError: { color: colors.dangerStrong, fontSize: type.meta },
    sheetNote: { color: colors.ink4, fontSize: type.label },
    sheetActions: { flexDirection: "row", justifyContent: "flex-end", gap: space.xl },
    cancel: { color: colors.ink3, fontSize: type.body },
    ok: { color: colors.accentText, fontSize: type.body, fontWeight: "600" },
    okDisabled: { opacity: 0.5 },
  });
