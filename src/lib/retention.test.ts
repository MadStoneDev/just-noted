import { describe, expect, it } from "vitest";
import { recoverableTrash } from "./retention";

const DAY = 86400000;

describe("recoverableTrash", () => {
  const now = 100 * DAY;
  it("hides notes past the window and stamps recoverableUntil", () => {
    const notes = [
      { id: "fresh", deletedAt: now - 2 * DAY },
      { id: "old", deletedAt: now - 31 * DAY },
      { id: "edge", deletedAt: now - 30 * DAY },
      { id: "none", deletedAt: null },
    ];
    expect(recoverableTrash(notes, 30, 0, now)).toEqual([{ id: "fresh", deletedAt: now - 2 * DAY, recoverableUntil: now + 28 * DAY }]);
  });

  it("measures from the downgrade grace anchor when later than the deletion", () => {
    const notes = [{ id: "old", deletedAt: now - 50 * DAY }];
    expect(recoverableTrash(notes, 30, now - 10 * DAY, now)).toEqual([{ ...notes[0], recoverableUntil: now + 20 * DAY }]);
  });
});
