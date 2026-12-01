import { describe, expect, it } from "vitest";
import { DAY_MS, trashCountdownLabel, trashCountdownTone, trashDaysLeft, trashSummary } from "./trash";

describe("trash countdown", () => {
  const now = Date.UTC(2026, 11, 1, 12);
  it("days left, rounded up, never negative", () => {
    expect(trashDaysLeft(now + 30 * DAY_MS, now)).toBe(30);
    expect(trashDaysLeft(now + 1, now)).toBe(1);
    expect(trashDaysLeft(now - DAY_MS, now)).toBe(0);
  });
  it("tones like the web", () => {
    expect(trashCountdownTone(2)).toBe("danger");
    expect(trashCountdownTone(13)).toBe("warn");
    expect(trashCountdownTone(14)).toBe("muted");
  });
  it("labels and summary", () => {
    expect(trashCountdownLabel(1)).toBe("1 day left");
    expect(trashCountdownLabel(5)).toBe("5 days left");
    expect(trashSummary(0, 30)).toBe("Deleted notes appear here for 30 days, then they're gone for good.");
    expect(trashSummary(2, 60)).toBe("2 notes · deleted notes are removed after 60 days");
  });
});
