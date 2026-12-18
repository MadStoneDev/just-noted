// The speak sheet: "Speak a note" (a new note) and "Speak into this note".
// The words appear as they're heard; Stop hands them over. What can go wrong
// with the words is in speak-session.ts; this file draws it and deals with the
// phone (permissions, language packs, the app leaving the screen).
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, AppState, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "@/components/bottom-sheet";
import { IconLock, IconMicrophone, IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlayerStopFilled } from "@/components/icons";
import * as haptics from "@/lib/haptics";
import { useTheme, type Theme } from "@/theme";
import { downloadLanguage, phoneRecogniser, platform, prepare, releaseAudio } from "./recogniser";
import { languageName, limitWarning, problemText, sameLanguage, timerLabel, type Problem } from "./speak-rules";
import { SpeakSession, type SessionState } from "./speak-session";

const KEEP_AWAKE = "speak-note";

export function SpeakSheet({
  visible,
  title,
  onClose,
  onWords,
}: {
  visible: boolean;
  title: "Speak a note" | "Speak into this note";
  /** The sheet is closing (Cancel, or just before onWords). */
  onClose: () => void;
  /** Stop, or the 5 minutes are up: the words, never empty. */
  onWords: (text: string) => void;
}) {
  const [hasWords, setHasWords] = useState(false);
  // A tap outside, or Back, with words on the sheet: asked about, never just dropped.
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (visible) return;
    setHasWords(false);
    setAsking(false);
  }, [visible]);
  return (
    <BottomSheet visible={visible} onClose={() => (hasWords ? setAsking(true) : onClose())} swipeToClose={!hasWords} accessibilityLabel={title}>
      {visible ? (
        <SpeakBody
          title={title}
          asking={asking}
          onKeepGoing={() => setAsking(false)}
          onHasWords={setHasWords}
          onClose={onClose}
          onWords={(text) => {
            onClose();
            onWords(text);
          }}
        />
      ) : null}
    </BottomSheet>
  );
}

function SpeakBody({
  title,
  asking,
  onKeepGoing,
  onHasWords,
  onClose,
  onWords,
}: {
  title: string;
  asking: boolean;
  onKeepGoing: () => void;
  onHasWords: (has: boolean) => void;
  onClose: () => void;
  onWords: (text: string) => void;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const session = useRef<SpeakSession | null>(null);
  const [state, setState] = useState<SessionState | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [phoneLanguage, setPhoneLanguage] = useState<string | null>(null);
  const attempt = useRef(0);
  const onWordsRef = useRef(onWords);
  onWordsRef.current = onWords;

  const begin = useCallback(async (onlyInstalled = false) => {
    const mine = ++attempt.current;
    session.current?.cancel();
    session.current = null;
    setProblem(null);
    setState(null);
    const ready = await prepare(onlyInstalled).catch(() => ({ ok: false as const, problem: { kind: "microphone" } as Problem }));
    if (attempt.current !== mine) return; // closed, or started again meanwhile
    if (!ready.ok) return setProblem(ready.problem);
    setPhoneLanguage(ready.phoneLanguage);
    const run = new SpeakSession({
      recogniser: phoneRecogniser,
      languages: ready.languages,
      platform,
      onChange: (st) => {
        if (attempt.current !== mine) return;
        setState(st);
        if (st.problem) setProblem(st.problem);
      },
      onDone: (text) => {
        haptics.success();
        onWordsRef.current(text);
      },
    });
    session.current = run;
    run.start();
  }, []);

  useEffect(() => {
    void begin();
    void activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
    return () => {
      // A counter, not a node: whatever it's at now, anything still on its way is out of date.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      attempt.current++;
      session.current?.cancel();
      session.current = null;
      void deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
      // Once the recogniser has let go of the microphone.
      setTimeout(() => void releaseAudio(), 400);
    };
  }, [begin]);

  // Leaving the app turns the microphone off (the words stay). Coming back
  // from Settings with what was missing now allowed: carry on by itself.
  const problemRef = useRef(problem);
  problemRef.current = problem;
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "background") session.current?.pause("interruption");
      else if (st === "active" && problemRef.current && ["denied", "dictationOff"].includes(problemRef.current.kind)) void begin();
    });
    return () => sub.remove();
  }, [begin]);

  const text = state?.text ?? "";
  const hasWords = !!text;
  useEffect(() => onHasWords(hasWords), [hasWords, onHasWords]);
  useEffect(() => {
    if (asking) session.current?.pause();
  }, [asking]);

  if (problem) {
    return (
      <ProblemView
        title={title}
        problem={problem}
        onClose={onClose}
        onRetry={() => void begin()}
        onDownload={async (language) => {
          setProblem({ kind: "downloading", language });
          const mine = attempt.current;
          const r = await downloadLanguage(language);
          if (attempt.current !== mine) return;
          if (r === "done") void begin();
          else if (r === "failed") void begin(true);
        }}
      />
    );
  }

  const phase = state?.phase ?? "starting";
  const paused = phase === "paused";
  const busy = phase === "starting" || phase === "finishing";
  const warning = limitWarning(state?.elapsedMs ?? 0);
  const language = state && (!phoneLanguage || !sameLanguage(state.language, phoneLanguage)) ? `Listening in ${languageName(state.language)}` : null;
  const line =
    warning ??
    (phase === "finishing"
      ? "Finishing…"
      : state?.pausedBy === "interruption"
        ? "Paused: your words are safe"
        : state?.pausedBy === "microphone"
          ? "The microphone stopped: your words are safe"
          : paused
            ? "Paused"
            : language);

  return (
    <View>
      <View style={s.head}>
        <Text style={s.title} accessibilityRole="header">
          {title}
        </Text>
        <Text style={[s.timer, warning ? s.timerWarn : null]} accessibilityLabel={`${timerLabel(state?.elapsedMs ?? 0)} of 5 minutes`} testID="speak-timer">
          {timerLabel(state?.elapsedMs ?? 0)}
        </Text>
      </View>
      <Level levels={state?.levels ?? []} on={phase === "listening"} />
      <Words text={text} placeholder={phase === "listening" ? "Start speaking…" : phase === "starting" ? "Getting ready…" : paused ? "Paused" : ""} />
      <Text style={[s.line, warning ? s.lineWarn : null]} accessibilityLiveRegion="polite" numberOfLines={1}>
        {line ?? " "}
      </Text>
      {asking ? (
        <View style={s.ask}>
          <Text style={s.askText}>Discard these words?</Text>
          <View style={s.askRow}>
            <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [s.askBtn, pressed && s.pressed]} testID="speak-discard">
              <Text style={s.askDiscard}>Discard</Text>
            </Pressable>
            <Pressable onPress={onKeepGoing} accessibilityRole="button" style={({ pressed }) => [s.askBtn, s.askKeep, pressed && s.pressed]} testID="speak-keep">
              <Text style={s.askKeepText}>Keep them</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={s.controls}>
          <View style={s.side}>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cancel" accessibilityHint="Closes without saving" style={({ pressed }) => [s.sideBtn, pressed && s.pressed]} testID="speak-cancel">
              <Text style={s.sideText}>Cancel</Text>
            </Pressable>
          </View>
          <Pressable
            onPress={() => session.current?.finish()}
            disabled={!state || phase === "finishing"}
            accessibilityRole="button"
            accessibilityLabel="Stop and save"
            style={({ pressed }) => [s.stop, pressed && s.stopPressed]}
            testID="speak-stop"
          >
            {phase === "finishing" ? <ActivityIndicator color={theme.colors.accentOnFill} /> : <IconPlayerStopFilled size={34} color={theme.colors.accentOnFill} />}
          </Pressable>
          <View style={s.side}>
            <Pressable
              onPress={() => (haptics.select(), paused ? session.current?.resume() : session.current?.pause())}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={paused ? "Resume" : "Pause"}
              accessibilityState={{ disabled: busy }}
              style={({ pressed }) => [s.sideBtn, s.pause, pressed && s.pressed, busy && s.dim]}
              testID="speak-pause"
            >
              {paused ? <IconPlayerPlayFilled size={18} color={theme.colors.ink2} /> : <IconPlayerPauseFilled size={18} color={theme.colors.ink2} />}
              <Text style={s.sideText}>{paused ? "Resume" : "Pause"}</Text>
            </Pressable>
          </View>
        </View>
      )}
      <NothingUploaded />
    </View>
  );
}

function NothingUploaded() {
  const theme = useTheme();
  const s = styles(theme);
  return (
    <View style={s.promise} accessible accessibilityLabel="Nothing is uploaded">
      <IconLock size={13} color={theme.colors.ink4} strokeWidth={1.8} />
      <Text style={s.promiseText}>Nothing is uploaded</Text>
    </View>
  );
}

/** The words, large, following the last line unless the reader has scrolled up. */
function Words({ text, placeholder }: { text: string; placeholder: string }) {
  const s = styles(useTheme());
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const atEnd = useRef(true);
  return (
    <ScrollView
      ref={scroll}
      style={s.words}
      contentContainerStyle={s.wordsContent}
      onContentSizeChange={() => {
        if (atEnd.current) scroll.current?.scrollToEnd({ animated: false });
      }}
      scrollEventThrottle={64}
      onScroll={({ nativeEvent: e }) => (atEnd.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 40)}
      testID="speak-words"
    >
      <Text style={[s.wordsText, !text && s.wordsEmpty]} maxFontSizeMultiplier={1.6}>
        {text || placeholder}
      </Text>
    </ScrollView>
  );
}

function Level({ levels, on }: { levels: number[]; on: boolean }) {
  const s = styles(useTheme());
  return (
    <View style={s.level} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {levels.map((v, i) => (
        <View key={i} style={[s.bar, { height: 4 + Math.round(v * 32) }, on && s.barOn]} />
      ))}
    </View>
  );
}

function ProblemView({
  title,
  problem,
  onClose,
  onRetry,
  onDownload,
}: {
  title: string;
  problem: Problem;
  onClose: () => void;
  onRetry: () => void;
  onDownload: (language: string) => void;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const p = problemText(problem, platform);
  return (
    <View testID={`speak-problem-${problem.kind}`}>
      <View style={s.head}>
        <Text style={s.title} accessibilityRole="header">
          {title}
        </Text>
      </View>
      <View style={s.problem} accessibilityLiveRegion="polite">
        <View style={s.problemIcon}>
          <IconMicrophone size={26} color={theme.colors.ink3} strokeWidth={1.8} />
        </View>
        <Text style={s.problemTitle}>{p.title}</Text>
        <Text style={s.problemText}>{p.message}</Text>
        {p.action ? (
          <Pressable
            onPress={() => {
              if (p.action === "settings") void Linking.openSettings().catch(() => {});
              else if (p.action === "download" && problem.kind === "download") onDownload(problem.language);
              else onRetry();
            }}
            accessibilityRole="button"
            style={({ pressed }) => [s.action, pressed && s.stopPressed]}
            testID="speak-action"
          >
            <Text style={s.actionText}>{p.actionLabel}</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [s.sideBtn, pressed && s.pressed]} testID="speak-close">
          <Text style={s.sideText}>Close</Text>
        </Pressable>
      </View>
      <NothingUploaded />
    </View>
  );
}

const SERIF = Platform.select({ ios: "Georgia", default: "serif" });

const styles = ({ colors, space, type, radius }: Theme) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 32 },
    title: { color: colors.ink, fontSize: type.title, fontWeight: "600" },
    timer: { color: colors.ink3, fontSize: type.title, fontVariant: ["tabular-nums"] },
    timerWarn: { color: colors.warn, fontWeight: "600" },
    level: { height: 40, marginTop: space.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    bar: { width: 4, borderRadius: 2, backgroundColor: colors.borderControlStrong },
    barOn: { backgroundColor: colors.accentFill },
    words: { height: 200, marginTop: space.md },
    wordsContent: { paddingVertical: space.xs },
    wordsText: { color: colors.ink, fontFamily: SERIF, fontSize: 26, lineHeight: 36 },
    wordsEmpty: { color: colors.ink5 },
    line: { marginTop: space.sm, textAlign: "center", color: colors.ink4, fontSize: type.meta },
    lineWarn: { color: colors.warn, fontWeight: "600" },
    controls: { height: 104, flexDirection: "row", alignItems: "center", justifyContent: "center" },
    side: { flex: 1, alignItems: "center" },
    sideBtn: { minWidth: 88, minHeight: 44, paddingHorizontal: space.md, alignItems: "center", justifyContent: "center", borderRadius: radius.md },
    sideText: { color: colors.ink2, fontSize: type.body, fontWeight: "600" },
    pause: { flexDirection: "row", gap: space.xs },
    dim: { opacity: 0.4 },
    pressed: { backgroundColor: colors.raisedSoft },
    stop: { width: 80, height: 80, borderRadius: 40, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentFill },
    stopPressed: { opacity: 0.8 },
    ask: { height: 104, alignItems: "center", justifyContent: "center", gap: space.sm },
    askText: { color: colors.ink, fontSize: type.body, fontWeight: "600" },
    askRow: { flexDirection: "row", gap: space.md },
    askBtn: { minWidth: 120, minHeight: 44, paddingHorizontal: space.lg, alignItems: "center", justifyContent: "center", borderRadius: radius.md },
    askDiscard: { color: colors.dangerStrong, fontSize: type.body, fontWeight: "600" },
    askKeep: { backgroundColor: colors.accentFill },
    askKeepText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
    promise: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs, paddingVertical: space.sm },
    promiseText: { color: colors.ink4, fontSize: type.meta },
    problem: { alignItems: "center", gap: space.md, paddingTop: space.lg },
    problemIcon: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: colors.raisedSoft },
    problemTitle: { color: colors.ink, fontSize: type.title, fontWeight: "600", textAlign: "center" },
    problemText: { color: colors.ink3, fontSize: type.body, lineHeight: 23, textAlign: "center" },
    action: { minHeight: 48, minWidth: 180, paddingHorizontal: space.xl, alignItems: "center", justifyContent: "center", borderRadius: radius.md, backgroundColor: colors.accentFill },
    actionText: { color: colors.accentOnFill, fontSize: type.body, fontWeight: "600" },
  });
