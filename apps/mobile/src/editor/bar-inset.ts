/**
 * The formatting bar's bottom padding: the full safe-area inset (Android
 * gesture bar or 3-button bar, iPhone home indicator) while the keyboard is
 * down, nothing once it's up (the bar then sits directly on the keyboard,
 * whose height already includes that area). `keyboardProgress` is 0 (hidden)
 * to 1 (shown), following the keyboard animation frame by frame.
 */
export function barBottomPadding(safeAreaBottom: number, keyboardProgress: number): number {
  "worklet";
  const p = Math.min(1, Math.max(0, keyboardProgress));
  return Math.round(safeAreaBottom * (1 - p));
}
