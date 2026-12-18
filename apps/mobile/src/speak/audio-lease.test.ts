import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AudioLease } from "./audio-lease";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("gives the sound back once nobody is using the microphone", () => {
  const lease = new AudioLease();
  const release = vi.fn();
  lease.releaseLater(lease.acquire(), release, 400);
  expect(release).not.toHaveBeenCalled();
  vi.advanceTimersByTime(400);
  expect(release).toHaveBeenCalledTimes(1);
});

it("the sheet reopened (or a chat recording started) meanwhile: the old release is skipped, the new one's happens", () => {
  const lease = new AudioLease();
  const first = vi.fn();
  const second = vi.fn();
  const a = lease.acquire();
  lease.releaseLater(a, first, 400);
  vi.advanceTimersByTime(200);
  const b = lease.acquire();
  vi.advanceTimersByTime(5000);
  expect(first).not.toHaveBeenCalled();
  expect(lease.holds(a)).toBe(false);
  expect(lease.holds(b)).toBe(true);
  lease.releaseLater(b, second, 400);
  vi.advanceTimersByTime(400);
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});
