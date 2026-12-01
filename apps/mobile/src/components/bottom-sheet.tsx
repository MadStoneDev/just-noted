// A bottom sheet: slides up over a dimmed screen; closes on a swipe down, a
// tap outside, or the Back button. Used by the sync status sheet, the note
// "…" menu and its sub-sheets.
import { useEffect, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, type Theme } from "@/theme";
import { sheetDragCloses } from "./bottom-sheet-math";

export { sheetDragCloses };

export function BottomSheet({
  visible,
  onClose,
  children,
  accessibilityLabel,
  maxHeight = "85%",
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  accessibilityLabel?: string;
  maxHeight?: `${number}%` | number;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const insets = useSafeAreaInsets();
  const dy = useSharedValue(0);

  useEffect(() => {
    if (visible) dy.value = 0;
  }, [visible, dy]);

  const pan = Gesture.Pan()
    .activeOffsetY(8)
    .failOffsetX([-20, 20])
    .onUpdate((e) => {
      dy.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (sheetDragCloses(e.translationY, e.velocityY)) {
        dy.value = withTiming(600, { duration: 160 }, () => runOnJS(onClose)());
      } else {
        dy.value = withTiming(0, { duration: 160 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dy.value }] }));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={s.root}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
          <GestureDetector gesture={pan}>
            <Animated.View
              style={[s.sheet, { paddingBottom: insets.bottom + 12, maxHeight }, sheetStyle]}
              accessibilityViewIsModal
              accessibilityLabel={accessibilityLabel}
            >
              <View style={s.handle} />
              {children}
            </Animated.View>
          </GestureDetector>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = ({ colors, space, radius }: Theme) =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" },
    sheet: {
      backgroundColor: colors.raised,
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      paddingHorizontal: space.lg,
      paddingTop: space.sm,
    },
    handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.hairline, marginBottom: space.md },
  });
