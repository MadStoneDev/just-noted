import { describe, expect, it } from "vitest";
import { taskSwipeCommits, taskSwipeMove, taskSwipeShift, TASK_SWIPE_COMMIT } from "./task-swipe";

describe("task swipe", () => {
  it("a clear leftward swipe takes over and ticks past the threshold", () => {
    let s = taskSwipeMove("undecided", -5, 1);
    expect(s).toBe("undecided");
    s = taskSwipeMove(s, -20, 3);
    expect(s).toBe("swiping");
    expect(taskSwipeCommits(s, -(TASK_SWIPE_COMMIT + 1))).toBe(true);
    expect(taskSwipeCommits(s, -30)).toBe(false);
  });

  it("rightward swipes are never ours (the drawer's)", () => {
    expect(taskSwipeMove("undecided", 20, 0)).toBe("ignored");
    expect(taskSwipeCommits("ignored", -200)).toBe(false);
  });

  it("vertical movement is a scroll", () => {
    expect(taskSwipeMove("undecided", -10, 30)).toBe("ignored");
  });

  it("the item follows the finger with resistance, capped", () => {
    expect(taskSwipeShift(10)).toBe(0);
    expect(taskSwipeShift(-50)).toBe(-30);
    expect(taskSwipeShift(-500)).toBe(-64);
  });
});
