import { describe, expect, it, vi } from "vitest";
import { jumpToAnchor, registerAnchorApi, whenAnchorApi, type AnchorApi } from "./note-anchor-bridge";

const anchor = { relStart: "a", relEnd: "b", quote: "q" };
const api = (scrollTo: AnchorApi["scrollTo"]): AnchorApi => ({ capture: () => null, scrollTo });

describe("chat quote jumps", () => {
  it("a quote tapped before the live editor is ready waits for it", async () => {
    const scrollTo = vi.fn(() => true);
    const p = jumpToAnchor("room-wait", anchor, 2000);
    await new Promise((r) => setTimeout(r, 30));
    const off = registerAnchorApi("room-wait", api(scrollTo));
    await expect(p).resolves.toBe(true);
    expect(scrollTo).toHaveBeenCalledWith(anchor);
    off();
  });

  it("no live editor in time: false", async () => {
    await expect(whenAnchorApi("room-none", 20)).resolves.toBeNull();
    await expect(jumpToAnchor("room-none", anchor, 20)).resolves.toBe(false);
  });

  it("a just-bound editor that can't map the quote yet gets a moment; a quote that's gone fails", async () => {
    let n = 0;
    const off = registerAnchorApi("room-settle", api(() => ++n >= 3));
    await expect(jumpToAnchor("room-settle", anchor, 100, 1000)).resolves.toBe(true);
    off();
    const off2 = registerAnchorApi("room-gone", api(() => false));
    await expect(jumpToAnchor("room-gone", anchor, 100, 150)).resolves.toBe(false);
    off2();
  });
});
