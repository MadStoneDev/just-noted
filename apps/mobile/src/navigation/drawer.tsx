// The two-stage left drawer (like JustSent). The editor stays where it is
// underneath; the drawer slides over it.
//
//   stage 1  the active side panel (Notes, Notebooks or Shared), screen width
//            minus the rail's, so a rail-wide strip of the editor shows
//   stage 2  the permanent rail slides in on the left and the panel shifts
//            right: rail + panel fill the screen (switch panel, New note,
//            Notifications, Roadmap, Settings, account)
//
// Gestures (react-native-gesture-handler 3 + Reanimated 4, on the UI thread):
//  - Closed: a clear rightward swipe anywhere on the header or the note opens
//    the panel (not edge-only: Android's Back gesture owns the edges). Never
//    from the formatting bar, a wide table or a code block: their sideways
//    scrolling wins.
//  - Open: a swipe anywhere on the drawer or the dimmed editor moves it.
//    A slow swipe moves one stage (rail first when closing); a fling closing
//    closes both at once. Rules and thresholds: drawer-math.ts.
//  - Tap the dimmed editor to close. Android back closes one stage.
//  - Reduce Motion: the drawer jumps to its stage instead of sliding.
//
// The rail sits to the LEFT of the panel: stage 2 slides the pair right, so
// the panel stays in view next to the rail.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BackHandler, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  GestureDetector,
  GestureStateManager,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
  type PanGesture,
} from "react-native-gesture-handler";
import Animated, {
  type SharedValue,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  clampDrag,
  drawerLayout,
  drawerTranslateX,
  openSwipeDecision,
  pointInRects,
  settleTarget,
  stagePositions,
  type Rect,
} from "./drawer-math";

export const RAIL_WIDTH = 72;
const DURATION = 240;

export type DrawerStage = 0 | 1 | 2;

interface DrawerControl {
  stage: DrawerStage;
  open: (stage?: 1 | 2) => void;
  close: () => void;
  /**
   * Opening gestures for the closed drawer: wrap the header and the note area
   * in a GestureDetector with these (one gesture per detector). Not the
   * formatting bar: its own horizontal scrolling always wins there.
   */
  openGestures: { header: PanGesture; content: PanGesture } | null;
  /** Areas (window coordinates) where a swipe scrolls sideways and must not open the drawer. */
  scrollableRects: SharedValue<Rect[]> | null;
}

const DrawerCtx = createContext<DrawerControl>({
  stage: 0,
  open: () => {},
  close: () => {},
  openGestures: null,
  scrollableRects: null,
});
export const useDrawer = () => useContext(DrawerCtx);

export function TwoStageDrawer({
  rail,
  panel,
  children,
}: {
  rail: ReactNode;
  panel: ReactNode;
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Stage 1: panel = screen − rail (a rail-wide strip of the editor shows);
  // stage 2: rail + panel = the screen. See drawerLayout.
  const layout = drawerLayout(width, RAIL_WIDTH);
  const { panelW, total } = layout;
  const reduceMotion = useReducedMotion();

  const pos = useSharedValue(0);
  const start = useSharedValue(0);
  const [stage, setStage] = useState<DrawerStage>(0);

  const stageOf = useCallback(
    (target: number): DrawerStage => {
      const st = stagePositions(panelW, RAIL_WIDTH);
      return target >= st[2] ? 2 : target >= st[1] ? 1 : 0;
    },
    [panelW],
  );
  const settledAt = useCallback((target: number) => setStage(stageOf(target)), [stageOf]);

  // From the UI thread (a gesture ended).
  const settleUI = (target: number) => {
    "worklet";
    pos.value = reduceMotion ? target : withTiming(target, { duration: DURATION, easing: Easing.out(Easing.cubic) });
    scheduleOnRN(settledAt, target);
  };

  // From JS (a button, Android back).
  const goTo = useCallback(
    (target: number) => {
      pos.value = reduceMotion ? target : withTiming(target, { duration: DURATION, easing: Easing.out(Easing.cubic) });
      settledAt(target);
    },
    [pos, reduceMotion, settledAt],
  );

  // ── Opening the closed drawer: a clear rightward swipe from anywhere
  // (drawer-math.ts openSwipeDecision). Manually activated, so the note keeps
  // every touch (taps, scrolling, selecting, leftward task swipes) until the
  // swipe is unmistakably the drawer's.
  const scrollableRects = useSharedValue<Rect[]>([]);
  const downX = useSharedValue(0);
  const downY = useSharedValue(0);
  const downAt = useSharedValue(0);
  const downOnScrollable = useSharedValue(false);
  const openCallbacks = {
    manualActivation: true,
    onTouchesDown: (e: { allTouches: { absoluteX: number; absoluteY: number }[] }) => {
      "worklet";
      const t = e.allTouches[0];
      if (!t) return;
      downX.value = t.absoluteX;
      downY.value = t.absoluteY;
      downAt.value = Date.now();
      downOnScrollable.value = pointInRects(t.absoluteX, t.absoluteY, scrollableRects.value);
    },
    onTouchesMove: (e: { handlerTag: number; allTouches: { absoluteX: number; absoluteY: number }[] }) => {
      "worklet";
      const t = e.allTouches[0];
      if (!t || e.allTouches.length > 1) {
        GestureStateManager.fail(e.handlerTag);
        return;
      }
      const d = openSwipeDecision(t.absoluteX - downX.value, t.absoluteY - downY.value, Date.now() - downAt.value, downOnScrollable.value);
      if (d === "activate") GestureStateManager.activate(e.handlerTag);
      else if (d === "fail") GestureStateManager.fail(e.handlerTag);
    },
    onBegin: () => {
      "worklet";
      start.value = pos.value;
    },
    onUpdate: (e: { translationX: number }) => {
      "worklet";
      pos.value = clampDrag(start.value, e.translationX, panelW, RAIL_WIDTH);
    },
    onDeactivate: (e: { velocityX: number }) => {
      "worklet";
      settleUI(settleTarget(start.value, pos.value, e.velocityX, panelW, RAIL_WIDTH));
    },
  };
  const headerOpen = usePanGesture(openCallbacks);
  const contentOpen = usePanGesture(openCallbacks);

  const control = useMemo<DrawerControl>(
    () => ({
      stage,
      open: (s = 1) => goTo(stagePositions(panelW, RAIL_WIDTH)[s]),
      close: () => goTo(0),
      openGestures: { header: headerOpen, content: contentOpen },
      scrollableRects,
    }),
    [stage, goTo, panelW, headerOpen, contentOpen, scrollableRects],
  );

  // Android back: one stage at a time.
  useEffect(() => {
    if (stage === 0) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      goTo(stagePositions(panelW, RAIL_WIDTH)[stage - 1]);
      return true;
    });
    return () => sub.remove();
  }, [stage, goTo, panelW]);

  // Keep the drawer on its stage when the width changes (rotation, split screen).
  useEffect(() => {
    pos.value = stagePositions(panelW, RAIL_WIDTH)[stage];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelW]);

  const callbacks = {
    activeOffsetX: [-10, 10] as [number, number],
    failOffsetY: [-16, 16] as [number, number],
    onBegin: () => {
      "worklet";
      start.value = pos.value;
    },
    onUpdate: (e: { translationX: number }) => {
      "worklet";
      pos.value = clampDrag(start.value, e.translationX, panelW, RAIL_WIDTH);
    },
    onDeactivate: (e: { velocityX: number }) => {
      "worklet";
      settleUI(settleTarget(start.value, pos.value, e.velocityX, panelW, RAIL_WIDTH));
    },
  };
  // The open drawer and its scrim: drag either way (drawer-math settleTarget).
  const drawerPan = usePanGesture(callbacks);
  // The dimmed editor: drag it like the drawer, or tap it to close.
  const scrimPan = usePanGesture(callbacks);
  const scrimTap = useTapGesture({
    maxDistance: 10,
    onActivate: () => {
      "worklet";
      settleUI(0);
    },
  });
  const scrimGesture = useCompetingGestures(scrimPan, scrimTap);

  const drawerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: drawerTranslateX(pos.value, layout) }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(pos.value, [0, panelW], [0, 0.45], "clamp"),
  }));

  return (
    <DrawerCtx.Provider value={control}>
      <View style={styles.fill}>
        {children}

        <GestureDetector gesture={scrimGesture}>
          <Animated.View
            style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}
            pointerEvents={stage === 0 ? "none" : "auto"}
            accessibilityLabel="Close menu"
            accessibilityRole="button"
            accessible={stage !== 0}
            onAccessibilityTap={control.close}
          />
        </GestureDetector>

        <GestureDetector gesture={drawerPan}>
          <Animated.View
            style={[styles.drawer, { width: total, paddingTop: insets.top, paddingBottom: insets.bottom }, drawerStyle]}
            accessibilityViewIsModal={stage !== 0}
            importantForAccessibility={stage === 0 ? "no-hide-descendants" : "auto"}
          >
            <View
              // Above the panel, so a rail button's long-press name can overlap it.
              style={{ width: RAIL_WIDTH, zIndex: 2, elevation: 2 }}
              importantForAccessibility={stage === 2 ? "auto" : "no-hide-descendants"}
            >
              {rail}
            </View>
            <View style={{ width: panelW, zIndex: 1 }}>{panel}</View>
          </Animated.View>
        </GestureDetector>
      </View>
    </DrawerCtx.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { backgroundColor: "#000" },
  drawer: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    flexDirection: "row",
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 4, height: 0 },
    elevation: 12,
  },
});
