// Long-press drag to reorder a FlatList (the notes list in Manual sort, as
// the web's drag). Hold a row (~350 ms): it lifts and follows the finger, a
// line shows where it will land, the list scrolls near its edges; let go to
// drop. A hold released without moving does what a long-press did (the
// note's menu). Rules: lib/drag-reorder.ts.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { View, type FlatList, type FlatListProps, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import * as haptics from "@/lib/haptics";
import { autoScrollStep, DRAG_SLOP, dropTarget, type RowBox } from "@/lib/drag-reorder";
import { useTheme } from "@/theme";

interface DragApi {
  enabled: boolean;
  draggingId: string | null;
  overId: string | null;
  /** Below (true) or above the target row. */
  overBelow: boolean;
  register: (id: string, y: number, h: number) => void;
  start: (id: string) => void;
  move: (dy: number, absY: number) => void;
  end: (dy: number) => void;
  cancel: () => void;
  ty: ReturnType<typeof useSharedValue<number>>;
}

const Ctx = createContext<DragApi | null>(null);

export function useDragReorder<T>({
  enabled,
  onDrop,
  onHold,
}: {
  enabled: boolean;
  /** Move `id` to where `targetId` is. */
  onDrop: (id: string, targetId: string) => void;
  /** A hold released without moving (the long-press action). */
  onHold: (id: string) => void;
}) {
  const listRef = useRef<FlatList<T>>(null);
  const rows = useRef(new Map<string, RowBox>());
  const scroll = useRef(0);
  const scrollAtStart = useRef(0);
  const content = useRef(0);
  const box = useRef({ top: 0, height: 0 });
  const listView = useRef<ComponentRef<typeof View>>(null);
  const lastAbsY = useRef(0);
  const lastDy = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [draggingId, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string | null; below: boolean }>({ id: null, below: false });
  const draggingRef = useRef<string | null>(null);
  const ty = useSharedValue(0);

  const target = useCallback((dy: number) => {
    const id = draggingRef.current;
    const r = id ? rows.current.get(id) : null;
    if (!id || !r) return { id: null as string | null, below: false };
    const centre = r.y + r.h / 2 + dy + (scroll.current - scrollAtStart.current);
    const t = dropTarget([...rows.current.values()], id, centre);
    const tr = t ? rows.current.get(t) : null;
    return { id: t, below: !!tr && tr.y > r.y };
  }, []);

  const stopTimer = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  const finish = useCallback(() => {
    stopTimer();
    draggingRef.current = null;
    setDragging(null);
    setOver({ id: null, below: false });
    ty.value = 0;
  }, [ty]);

  const api: DragApi = {
    enabled,
    draggingId,
    overId: over.id,
    overBelow: over.below,
    ty,
    register: (id, y, h) => rows.current.set(id, { id, y, h }),
    start: (id) => {
      draggingRef.current = id;
      scrollAtStart.current = scroll.current;
      lastDy.current = 0;
      setDragging(id);
      haptics.tap();
      listView.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => (box.current = { top: y, height: h }));
      stopTimer();
      timer.current = setInterval(() => {
        const step = autoScrollStep(lastAbsY.current, box.current.top, box.current.height);
        if (!step || !draggingRef.current) return;
        const maxOff = Math.max(0, content.current - box.current.height);
        const next = Math.max(0, Math.min(maxOff, scroll.current + step));
        if (next === scroll.current) return;
        scroll.current = next;
        listRef.current?.scrollToOffset({ offset: next, animated: false });
        ty.value = lastDy.current + (scroll.current - scrollAtStart.current);
        setOver(target(lastDy.current));
      }, 16);
    },
    move: (dy, absY) => {
      lastDy.current = dy;
      lastAbsY.current = absY;
      ty.value = dy + (scroll.current - scrollAtStart.current);
      const t = target(dy);
      setOver((o) => (o.id === t.id && o.below === t.below ? o : t));
    },
    end: (dy) => {
      const id = draggingRef.current;
      const t = target(dy);
      finish();
      if (!id) return;
      if (Math.abs(dy) < DRAG_SLOP && scroll.current === scrollAtStart.current) {
        onHold(id);
        return;
      }
      if (t.id) {
        haptics.select();
        onDrop(id, t.id);
      }
    },
    cancel: () => {
      if (draggingRef.current) finish();
    },
  };

  useEffect(() => () => stopTimer(), []);

  const listProps = {
    ref: listRef,
    scrollEnabled: !draggingId,
    scrollEventThrottle: 16,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!draggingRef.current) scroll.current = e.nativeEvent.contentOffset.y;
    },
    onContentSizeChange: (_w: number, h: number) => {
      content.current = h;
    },
    // Stable (module level): an inline component would remount every cell
    // on each render, mid-drag included.
    CellRendererComponent: DragCell as unknown as FlatListProps<T>["CellRendererComponent"],
  };

  return { listProps, listView, api };
}

/** Provide the drag state to the rows (wrap the FlatList). */
export function DragReorderProvider({ api, children }: { api: DragApi; children: ReactNode }) {
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/**
 * A FlatList cell: records its place in the list's content (a row's own
 * layout is relative to its cell), and lifts the dragged row above the rest.
 */
function DragCell({
  children,
  style,
  item,
  onLayout,
  ...rest
}: { children?: ReactNode; style?: object; item?: { id?: string }; onLayout?: (e: LayoutChangeEvent) => void } & Record<string, unknown>) {
  const d = useContext(Ctx);
  const id = item?.id;
  return (
    <View
      {...rest}
      onLayout={(e: LayoutChangeEvent) => {
        onLayout?.(e);
        if (id && d) d.register(id, e.nativeEvent.layout.y, e.nativeEvent.layout.height);
      }}
      style={[style, id && d?.draggingId === id ? { zIndex: 10, elevation: 10 } : null]}
    >
      {children}
    </View>
  );
}

/** One draggable row. */
export function DragRow({ id, children }: { id: string; children: ReactNode }) {
  const d = useContext(Ctx);
  const theme = useTheme();
  const dragging = d?.draggingId === id;
  const lifted = useAnimatedStyle(() => (dragging && d ? { transform: [{ translateY: d.ty.value }, { scale: 1.02 }] } : { transform: [] }));
  if (!d) return <>{children}</>;
  const pan = Gesture.Pan()
    .enabled(d.enabled)
    .activateAfterLongPress(350)
    .onStart(() => runOnJS(d.start)(id))
    .onUpdate((e) => runOnJS(d.move)(e.translationY, e.absoluteY))
    .onEnd((e) => runOnJS(d.end)(e.translationY))
    .onFinalize((_e, success) => {
      if (!success) runOnJS(d.cancel)();
    });
  const line = d.overId === id ? (
    <View pointerEvents="none" style={{ position: "absolute", left: 12, right: 12, height: 2, borderRadius: 1, backgroundColor: theme.colors.accentFill, [d.overBelow ? "bottom" : "top"]: 0 }} />
  ) : null;
  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          lifted,
          dragging && {
            backgroundColor: theme.colors.raised,
            shadowColor: "#000",
            shadowOpacity: 0.2,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 8,
            borderRadius: 10,
          },
        ]}
      >
        {children}
        {line}
      </Animated.View>
    </GestureDetector>
  );
}
