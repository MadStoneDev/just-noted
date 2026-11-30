// Which gesture handlers a touch reaches on the main screen (round 3, item 1:
// a sideways swipe on the formatting bar didn't scroll it).
//
// `handlersForTouch` is a port of how react-native-gesture-handler 3.3.0 on
// Android picks the handlers a new touch is delivered to
// (GestureHandlerOrchestrator.kt: traverseWithPointerEvents,
// extractGestureHandlers, recordViewHandlersForPointer,
// shouldHandlerlessViewBecomeTouchTarget). Only the parts this screen uses:
// pointerEvents, overflow clipping, translate transforms, and the native
// GestureDetector view (box-none; with one child it checks its own handlers'
// bounds against that child, ignoring the child's pointerEvents).
//
// The bug it reproduces: the scrim's detector was mounted while the drawer
// was closed, so its pan received every touch on the screen, the bar
// included. That pan activates after 10 px sideways and isn't cancelled when
// the bar's native ScrollView starts scrolling (it's not a legacy handler), so
// it took the swipe; a vertical move first made it fail (failOffsetY 16), which
// is why "up, then sideways" scrolled.
import { describe, expect, it } from "vitest";
import { drawerLayout, drawerTranslateX, scrimTakesTouches, stagePositions } from "./drawer-math";

type PointerEvents = "auto" | "none" | "box-none" | "box-only";

interface Node {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  translateX?: number;
  translateY?: number;
  pointerEvents?: PointerEvents;
  /** overflow: hidden, or a ScrollView (clips its content). */
  clips?: boolean;
  background?: boolean;
  detector?: boolean;
  handlers?: string[];
  children?: Node[];
}

function handlersForTouch(root: Node, px: number, py: number): string[] {
  const recorded: string[] = [];
  const isGroup = (v: Node) => v.children !== undefined;
  const inBounds = (v: Node, x: number, y: number) => x >= 0 && x <= v.w && y >= 0 && y <= v.h;
  // transformPointToChildViewCoords: parent coords → the child's own (untransformed) coords.
  const toChild = (x: number, y: number, c: Node): [number, number] => [x - c.x - (c.translateX ?? 0), y - c.y - (c.translateY ?? 0)];
  const clipping = (v: Node) => !isGroup(v) || !!v.clips;

  const record = (v: Node, x: number, y: number, useChildBounds = false): boolean => {
    let bv = v;
    let bx = x;
    let by = y;
    if (useChildBounds) {
      bv = v.children![0];
      [bx, by] = toChild(x, y, bv);
    }
    if (!v.handlers?.length || !inBounds(bv, bx, by)) return false;
    for (const h of v.handlers) if (!recorded.includes(h)) recorded.push(h);
    return true;
  };
  const handlerlessTarget = (v: Node, x: number, y: number, parent: Node | null) =>
    (!isGroup(v) || !!v.background || !!parent?.detector) && inBounds(v, x, y);

  const extract = (g: Node, x: number, y: number): boolean => {
    const kids = g.children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) {
      const c = kids[i];
      const [cx, cy] = toChild(x, y, c);
      if ((!clipping(c) || inBounds(c, cx, cy)) && traverse(c, cx, cy, g)) return true;
    }
    return false;
  };

  const traverse = (v: Node, x: number, y: number, parent: Node | null): boolean => {
    const pe = v.detector ? "box-none" : v.pointerEvents ?? "auto";
    switch (pe) {
      case "none":
        return false;
      case "box-only":
        return record(v, x, y) || handlerlessTarget(v, x, y, parent);
      case "box-none": {
        if (!isGroup(v)) return false;
        const found = extract(v, x, y);
        if (found) record(v, x, y);
        else if (v.detector) record(v, x, y, v.children!.length === 1);
        return found;
      }
      default: {
        const found = isGroup(v) ? extract(v, x, y) : false;
        return record(v, x, y) || found || handlerlessTarget(v, x, y, parent);
      }
    }
  };

  traverse(root, px, py, null);
  return recorded;
}

// ── The main screen (app/index.tsx, note-editor.tsx, format-bar.tsx, drawer.tsx) ──
// A 412 × 915 phone, keyboard up (300), formatting bar on it.
const W = 412;
const H = 915;
const TOP = 40; // status bar inset
const HEADER = 52;
const KEYBOARD = 300;
const BAR = 46;
const RAIL = 72;

function mainScreen(stage: 0 | 1 | 2, scrimDetectorWhenClosed: boolean): Node {
  const layout = drawerLayout(W, RAIL);
  const editorH = H - TOP - HEADER;
  const scrimDetector: Node = {
    name: "scrim-detector",
    detector: true,
    handlers: ["scrimPan", "scrimTap"],
    x: 0,
    y: 0,
    w: W,
    h: H,
    // Before the fix the touchable scrim was this detector's child, pointerEvents "none" while closed.
    children: [{ name: "scrim", x: 0, y: 0, w: W, h: H, pointerEvents: stage === 0 ? "none" : "auto", children: [] }],
  };
  const touchableScrim = scrimDetectorWhenClosed ? true : scrimTakesTouches(stage);
  return {
    name: "root",
    x: 0,
    y: 0,
    w: W,
    h: H,
    children: [
      {
        name: "drawer-host",
        x: 0,
        y: 0,
        w: W,
        h: H,
        children: [
          {
            name: "editor-screen",
            background: true,
            x: 0,
            y: 0,
            w: W,
            h: H,
            children: [
              {
                name: "header-detector",
                detector: true,
                handlers: ["headerOpen"],
                x: 0,
                y: TOP,
                w: W,
                h: HEADER,
                children: [{ name: "header", background: true, x: 0, y: 0, w: W, h: HEADER, children: [] }],
              },
              {
                name: "note-editor",
                x: 0,
                y: TOP + HEADER,
                w: W,
                h: editorH,
                children: [
                  {
                    name: "content",
                    background: true,
                    x: 0,
                    y: 0,
                    w: W,
                    h: editorH,
                    children: [
                      {
                        name: "content-detector",
                        detector: true,
                        handlers: ["contentOpen"],
                        x: 0,
                        y: 0,
                        w: W,
                        h: editorH - KEYBOARD - BAR, // the padding keeps the note above the bar
                        children: [{ name: "webview", x: 0, y: 0, w: W, h: editorH - KEYBOARD - BAR }],
                      },
                    ],
                  },
                  {
                    name: "bar-lift",
                    background: true,
                    x: 0,
                    y: editorH - BAR,
                    w: W,
                    h: BAR,
                    translateY: -KEYBOARD,
                    children: [
                      {
                        name: "format-bar",
                        background: true,
                        x: 0,
                        y: 0,
                        w: W,
                        h: BAR,
                        children: [
                          {
                            name: "bar-scroll", // React Native's ScrollView: native, no gesture-handler handler
                            clips: true,
                            x: 0,
                            y: 0,
                            w: W - BAR,
                            h: BAR,
                            children: Array.from({ length: 17 }, (_, i) => ({ name: `button-${i}`, x: 4 + i * 44, y: 4, w: 42, h: 38 })),
                          },
                          { name: "hide-keyboard", x: W - BAR, y: 0, w: BAR, h: BAR },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { name: "scrim-visual", pointerEvents: "none", x: 0, y: 0, w: W, h: H, children: [] },
          ...(touchableScrim ? [scrimDetector] : []),
          {
            name: "drawer-detector",
            detector: true,
            handlers: ["drawerPan"],
            x: 0,
            y: 0,
            w: layout.total,
            h: H,
            children: [
              {
                name: "drawer",
                background: true,
                x: 0,
                y: 0,
                w: layout.total,
                h: H,
                translateX: drawerTranslateX(stagePositions(layout.panelW, RAIL)[stage], layout),
                children: [
                  { name: "rail", x: 0, y: 0, w: RAIL, h: H, children: [] },
                  { name: "panel", x: RAIL, y: 0, w: layout.panelW, h: H, children: [] },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

const onBar = { x: W / 2, y: H - KEYBOARD - BAR / 2 };
const onNote = { x: W / 2, y: TOP + HEADER + 100 };
const onHeader = { x: W / 2, y: TOP + HEADER / 2 };

describe("touches on the main screen (gesture-handler 3 routing)", () => {
  it("reproduces the bug: with the scrim's detector mounted while closed, its pan gets swipes on the bar", () => {
    expect(handlersForTouch(mainScreen(0, true), onBar.x, onBar.y)).toEqual(expect.arrayContaining(["scrimPan"]));
  });

  it("closed: no gesture-handler handler gets a touch on the bar, so its ScrollView scrolls", () => {
    expect(handlersForTouch(mainScreen(0, false), onBar.x, onBar.y)).toEqual([]);
  });

  it("closed: the note and the header get only their opening swipe", () => {
    expect(handlersForTouch(mainScreen(0, false), onNote.x, onNote.y)).toEqual(["contentOpen"]);
    expect(handlersForTouch(mainScreen(0, false), onHeader.x, onHeader.y)).toEqual(["headerOpen"]);
  });

  it("open: the visible strip of the editor closes it, the drawer drags", () => {
    const strip = { x: W - RAIL / 2, y: onNote.y };
    expect(handlersForTouch(mainScreen(1, false), strip.x, strip.y)).toEqual(["scrimPan", "scrimTap"]);
    expect(handlersForTouch(mainScreen(1, false), W / 2, onNote.y)).toEqual(["drawerPan"]);
    expect(handlersForTouch(mainScreen(2, false), RAIL / 2, onNote.y)).toEqual(["drawerPan"]);
  });

  it("the scrim takes touches only while the drawer is open", () => {
    expect(scrimTakesTouches(0)).toBe(false);
    expect(scrimTakesTouches(1)).toBe(true);
    expect(scrimTakesTouches(2)).toBe(true);
  });
});
