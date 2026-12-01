// A sheet that slides in from the right over a dimmed screen; closes on a
// swipe right, a tap outside, or the Back button. The notebooks grid's stats.
import { useEffect, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, type Theme } from "@/theme";
import { sheetDragCloses } from "./bottom-sheet-math";

export function SideSheet({
  visible,
  onClose,
  children,
  accessibilityLabel,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const s = styles(theme);
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  const width = Math.min(360, Math.round(screenW * 0.86));
  const dx = useSharedValue(width);

  useEffect(() => {
    dx.value = visible ? withTiming(0, { duration: 200 }) : width;
  }, [visible, dx, width]);

  const close = () => {
    dx.value = withTiming(width, { duration: 160 }, () => runOnJS(onClose)());
  };

  const pan = Gesture.Pan()
    .activeOffsetX(8)
    .failOffsetY([-20, 20])
    .onUpdate((e) => {
      dx.value = Math.max(0, e.translationX);
    })
    .onEnd((e) => {
      // The bottom sheet's rule, sideways: far enough or a quick flick closes it.
      if (sheetDragCloses(e.translationX, e.velocityX)) {
        dx.value = withTiming(width, { duration: 160 }, () => runOnJS(onClose)());
      } else {
        dx.value = withTiming(0, { duration: 160 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateX: dx.value }] }));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={s.root}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel="Close" />
          <GestureDetector gesture={pan}>
            <Animated.View
              style={[s.sheet, { width, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }, sheetStyle]}
              accessibilityViewIsModal
              accessibilityLabel={accessibilityLabel}
            >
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
    root: { flex: 1, flexDirection: "row", justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" },
    sheet: {
      height: "100%",
      backgroundColor: colors.raised,
      borderTopLeftRadius: radius.lg,
      borderBottomLeftRadius: radius.lg,
      paddingHorizontal: space.lg,
    },
  });
