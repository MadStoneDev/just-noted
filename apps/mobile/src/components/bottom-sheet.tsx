// A bottom sheet: slides up over a dimmed screen; closes on a swipe down, a
// tap outside, or the Back button. Used by the sync status sheet, the note
// "…" menu and its sub-sheets. When the keyboard opens (a sheet with a text
// field) the sheet rides up on it, and shrinks if it no longer fits.
import { useEffect, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useTheme, type Theme } from "@/theme";
import { keyboardLift, sheetBottomPadding, sheetDragCloses } from "./bottom-sheet-math";

export { sheetDragCloses };

export function BottomSheet({
  visible,
  onClose,
  children,
  accessibilityLabel,
  maxHeight = "85%",
  swipeToClose = true,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  accessibilityLabel?: string;
  maxHeight?: `${number}%` | number;
  /** Off while a stray swipe would throw something away (speak-sheet.tsx). */
  swipeToClose?: boolean;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const insets = useSafeAreaInsets();
  const dy = useSharedValue(0);

  useEffect(() => {
    if (visible) dy.value = 0;
  }, [visible, dy]);

  const pan = Gesture.Pan()
    .enabled(swipeToClose)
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

  const keyboard = useReanimatedKeyboardAnimation();
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dy.value }],
    paddingBottom: sheetBottomPadding(insets.bottom, keyboard.progress.value),
  }));
  // The space under the sheet grows with the keyboard; maxHeight (a % of this
  // root's inner height) then shrinks the sheet to what is left above it.
  const rootStyle = useAnimatedStyle(() => ({ paddingBottom: keyboardLift(keyboard.height.value) }));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[s.root, rootStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
          <GestureDetector gesture={pan}>
            <Animated.View
              style={[s.sheet, { maxHeight }, sheetStyle]}
              accessibilityViewIsModal
              accessibilityLabel={accessibilityLabel}
            >
              <View style={s.handle} />
              <View style={s.body}>{children}</View>
            </Animated.View>
          </GestureDetector>
        </Animated.View>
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
    // Lets a ScrollView inside give way when the keyboard leaves less room.
    body: { flexShrink: 1 },
    handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.hairline, marginBottom: space.md },
  });
