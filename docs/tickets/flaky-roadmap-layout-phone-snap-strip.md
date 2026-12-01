# E2E: roadmap phone "tabs drive the snap strip" ends 1px off (scrollLeft 1, not 0)

- **Status:** open. Found 2026-12-01 during milestone (c) of the mobile plan.
- **Severity:** low. A test failure; on screen the strip looks right (Under review is selected and in view).
- **Area:** `e2e/roadmap-layout.spec.ts:109` ("roadmap — phone › tabs drive the snap strip and follow swipes"); `src/components/roadmap-view.tsx` (the scroll-snap strip below `lg`: `scrollToPanel`, `syncFromScroll`, the `ResizeObserver`).

## What was seen

The test failed in both full E2E runs on 2026-12-01 (local stack, 2 workers, production build):

- a baseline on the clean branch (`67c88ac`), before any milestone (c) change
- the run with milestone (c), which doesn't touch the roadmap

So it's failing every time in this environment, not only now and then. It hasn't been run on its own yet to see whether it ever passes.

```
roadmap-layout.spec.ts:140
  await page.locator(STRIP).evaluate((el) => el.scrollTo({ left: 0 }));
  await expect(page.getByRole("tab", { name: /Under review/ })).toHaveAttribute("aria-selected", "true");
> expect(await scrollLeft(page)).toBe(0);
  Expected: 0
  Received: 1
```

Every step before it passes: the tap on Shipped, its panel in view, no layout shift, the vertical list scroll. The strip ends up 1px past the first list.

## Possible causes (not checked)

1. **A smooth scroll still running.** Tapping Shipped calls `scrollToPanel(idx, true)`, which uses `behavior: "smooth"` unless reduced motion is on. The test then scrolls to `left: 0` straight away. If the smooth scroll, or the snap that follows it, is still settling, the strip can end up a pixel off. The `aria-selected` wait passes as soon as `panelIndexAt` rounds to panel 0, which is before the strip stops moving.
2. **Rounding.** At a 390px viewport with `isMobile` and a device scale factor, `clientWidth` or the snap points can be fractional. `scrollToPanel` skips a scroll that is under 1px away (`< 1`), so a 1px offset left by snapping is never corrected.
3. **The `ResizeObserver` scrolling again** (`activeRef.current * el.clientWidth`) while the active panel is still Shipped, which is undone by the snap only partly.

## To do

- Run it alone a few times (`npx playwright test e2e/roadmap-layout.spec.ts:109 --repeat-each=10`) and look at the video in `test-results/`.
- If the cause is the test reading too early: wait for the strip to settle (`expect.poll(() => scrollLeft(page)).toBe(0)`, or wait for `scrollend`) instead of reading once.
- If `scrollLeft` really settles at 1: fix the strip (round the target, or snap to the nearest panel on `scrollend`), not the test.
