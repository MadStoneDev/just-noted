import { describe, expect, it } from "vitest";
import { colorForUser } from "@justnoted/core";
import { activityLabel, isIdle, presenceList, privateFromConfig } from "./presence-rules";

describe("presence", () => {
  it("one member per user, me first, with the web's colour", () => {
    const list = presenceList(
      { u2: [{ handle: "zed", lastActive: 5 }], me: [{ handle: "me", avatarUrl: "a.png", lastActive: 9 }], u3: [{}] },
      "me",
      100,
    );
    expect(list.map((u) => u.userId)).toEqual(["me", "u3", "u2"]);
    expect(list[0]).toMatchObject({ handle: "me", avatarUrl: "a.png", self: true, color: colorForUser("me") });
    expect(list[1]).toMatchObject({ handle: "someone", lastActive: 100, self: false });
  });

  it("the web's activity wording", () => {
    expect(activityLabel(0, 29_000)).toBe("editing now");
    expect(activityLabel(0, 31_000)).toBe("idle 1m");
    expect(activityLabel(0, 5 * 60_000)).toBe("idle 5m");
    expect(isIdle(0, 30_000)).toBe(true);
    expect(isIdle(0, 29_999)).toBe(false);
  });

  it("private channels follow the server's one setting (an older server: presence's)", () => {
    expect(privateFromConfig({ realtime: { privatePresence: true, privateCollab: true } })).toBe(true);
    expect(privateFromConfig({ realtime: { privatePresence: false, privateCollab: false } })).toBe(false);
    expect(privateFromConfig({ realtime: { privatePresence: true } })).toBe(true);
    expect(privateFromConfig({})).toBe(false);
  });
});
