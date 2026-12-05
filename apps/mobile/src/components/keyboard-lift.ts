// Keeps a Modal's content above the on-screen keyboard. Android draws edge to
// edge, so a Modal's window is not resized when the keyboard opens: without
// this, a sheet or dialog with a text field ends up under the keyboard.
// keyboard-controller reports the keyboard inside Modals too (its height is
// negative: how far up the keyboard reaches), on Android and iOS alike.
import { useAnimatedStyle } from "react-native-reanimated";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { keyboardLift } from "./bottom-sheet-math";

/**
 * An animated style for a Modal's full-screen root: its bottom padding is
 * `base` plus the keyboard's height, so centred or bottom-aligned content
 * sits in the space left above the keyboard.
 */
export function useKeyboardLift(base = 0) {
  const kb = useReanimatedKeyboardAnimation();
  return useAnimatedStyle(() => ({ paddingBottom: base + keyboardLift(kb.height.value) }));
}

