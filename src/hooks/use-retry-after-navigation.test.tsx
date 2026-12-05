// @vitest-environment jsdom
//
// A server action still in flight when a navigation starts never settles in
// Next.js, so a loader that is pending across a route change must try again.

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, vi, afterEach } from "vitest";

const nav = vi.hoisted(() => ({ path: "/n/abc" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));

import { useRetryAfterNavigation } from "./use-retry-after-navigation";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ pending, retry }: { pending: boolean; retry: () => void }) {
  useRetryAfterNavigation(pending, retry);
  return null;
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  nav.path = "/n/abc";
});

function mount(pending: boolean, retry: () => void) {
  root = createRoot(document.createElement("div"));
  act(() => root!.render(<Probe pending={pending} retry={retry} />));
  return (p: boolean, r = retry) => act(() => root!.render(<Probe pending={p} retry={r} />));
}

describe("useRetryAfterNavigation", () => {
  it("does nothing on mount", () => {
    const retry = vi.fn();
    mount(true, retry);
    expect(retry).not.toHaveBeenCalled();
  });

  it("retries once when the route changes while pending", () => {
    const retry = vi.fn();
    const rerender = mount(true, retry);
    nav.path = "/";
    rerender(true);
    expect(retry).toHaveBeenCalledTimes(1);
    rerender(true); // same route: no second retry
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("leaves a finished load alone", () => {
    const retry = vi.fn();
    const rerender = mount(false, retry);
    nav.path = "/";
    rerender(false);
    expect(retry).not.toHaveBeenCalled();
  });

  it("calls the latest retry", () => {
    const first = vi.fn();
    const second = vi.fn();
    const rerender = mount(true, first);
    nav.path = "/";
    rerender(true, second);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
