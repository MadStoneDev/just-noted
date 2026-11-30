import { describe, expect, it } from "vitest";
import { EditorSession } from "./editor-session";

const clock = () => {
  let t = 1000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe("EditorSession", () => {
  it("the load re-serialisation of a stored note is adopted, never saved", () => {
    const c = clock();
    const s = new EditorSession("n", "* a\n* b", c.now);
    s.loaded();
    c.advance(150);
    expect(s.change("- a\n- b\n")).toBe("adopt");
  });

  it("typing after load is saved, even in the first second", () => {
    const c = clock();
    const s = new EditorSession("n", "hello", c.now);
    s.loaded();
    c.advance(50);
    s.inputSeen();
    expect(s.change("hello!")).toBe("persist");
  });

  it("a new (empty) note's first emission is a keystroke", () => {
    const c = clock();
    const s = new EditorSession("n", "", c.now);
    s.loaded();
    expect(s.change("h")).toBe("persist");
  });

  it("after the load window an uninputted change still saves (outer bound only)", () => {
    const c = clock();
    const s = new EditorSession("n", "x", c.now);
    s.loaded();
    c.advance(5000);
    expect(s.change("x y")).toBe("persist");
  });

  it("typing back to the saved text writes it (so a queued save matches)", () => {
    const c = clock();
    const s = new EditorSession("n", "abc", c.now);
    s.loaded();
    s.inputSeen();
    expect(s.change("abcd")).toBe("persist");
    expect(s.change("abcd")).toBe("persist");
  });
});
