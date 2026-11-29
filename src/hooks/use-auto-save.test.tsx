// @vitest-environment jsdom
//
// useAutoSave's quick retries after a failed save: spaced 1-2-4 s (they used to
// fire back to back, all inside ~50 ms, so a short blip left "Not saved" up
// until the 30 s timer), each attempt told how many retries are left (the
// editor shows "Not saved" only at 0), and a new edit or a flush replacing a
// waiting retry.

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useAutoSave, QUICK_RETRY_DELAYS_MS, type SaveAttempt } from "./use-auto-save";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

type SaveFn = (content: string, isManual?: boolean, attempt?: SaveAttempt) => Promise<boolean>;
let api: ReturnType<typeof useAutoSave> | null = null;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

function Harness({ save }: { save: SaveFn }) {
  api = useAutoSave("start", save, 2000);
  return null;
}

function mount(save: SaveFn) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Harness save={save} />));
}

async function edit(text: string) {
  api!.setLatestContent(text);
  api!.debouncedSave();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  api = null;
  vi.useRealTimers();
});

describe("useAutoSave quick retries", () => {
  it("backs off 1-2-4 s between attempts and counts down retriesLeft", async () => {
    const calls: { at: number; left: number | undefined }[] = [];
    const t0 = Date.now();
    const save = vi.fn<SaveFn>(async (_c, _m, attempt) => {
      calls.push({ at: Date.now() - t0, left: attempt?.retriesLeft });
      return false;
    });
    mount(save);
    await edit("one");
    expect(calls).toHaveLength(1); // no back-to-back burst
    await advance(QUICK_RETRY_DELAYS_MS[0] - 1);
    expect(calls).toHaveLength(1);
    await advance(1);
    expect(calls).toHaveLength(2);
    await advance(QUICK_RETRY_DELAYS_MS[1]);
    expect(calls).toHaveLength(3);
    await advance(QUICK_RETRY_DELAYS_MS[2]);
    expect(calls).toHaveLength(4);
    expect(calls.map((c) => c.left)).toEqual([3, 2, 1, 0]);
    // Exhausted: nothing more until the slow (30 s) timer.
    await advance(10_000);
    expect(calls).toHaveLength(4);
    expect(api!.isDirty()).toBe(true);
  });

  it("a retry that gets through marks the content saved and stops retrying", async () => {
    let n = 0;
    const save = vi.fn<SaveFn>(async () => ++n > 1);
    mount(save);
    await edit("two");
    expect(api!.isDirty()).toBe(true);
    await advance(QUICK_RETRY_DELAYS_MS[0]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(api!.isDirty()).toBe(false);
    await advance(20_000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("a new edit while a retry waits saves the newest text, with a fresh retry count", async () => {
    const seen: { content: string; left: number | undefined }[] = [];
    let fail = true;
    const save = vi.fn<SaveFn>(async (content, _m, attempt) => {
      seen.push({ content, left: attempt?.retriesLeft });
      return !fail;
    });
    mount(save);
    await edit("a");
    fail = false;
    await edit("a b"); // 2 s debounce: lands after the 1 s retry, which saved "a b" already
    expect(seen[0]).toEqual({ content: "a", left: 3 });
    expect(seen.at(-1)!.content).toBe("a b");
    expect(api!.isDirty()).toBe(false);
  });

  it("flush replaces a waiting retry and tells the save it is the last attempt", async () => {
    const seen: (number | undefined)[] = [];
    const save = vi.fn<SaveFn>(async (_c, _m, attempt) => {
      seen.push(attempt?.retriesLeft);
      return seen.length > 1;
    });
    mount(save);
    await edit("flush me");
    await act(async () => {
      await api!.flushSave();
    });
    expect(seen).toEqual([3, 0]);
    await advance(10_000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("cancelSave drops a waiting retry", async () => {
    const save = vi.fn<SaveFn>(async () => false);
    mount(save);
    await edit("undo me");
    api!.cancelSave();
    await advance(10_000);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
