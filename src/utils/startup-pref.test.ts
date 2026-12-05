// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const server = { onOpen: "fresh" as "last" | "fresh", saves: [] as string[] };
vi.mock("@/app/actions/userSettingsActions", () => ({
  getUserSettings: async () => ({ startup: { onOpen: server.onOpen } }),
  updateStartupPref: async (v: "last" | "fresh") => {
    server.saves.push(v);
    server.onOpen = v;
    return { success: true };
  },
}));

import { __resetStartupPref, bootOnOpen, readPendingOnOpen, setPendingOnOpen } from "./startup-pref";

describe("When I open JustNoted (web)", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetStartupPref();
    server.onOpen = "fresh";
    server.saves = [];
  });

  it("the server's choice decides the page load", async () => {
    await expect(bootOnOpen("acc1")).resolves.toBe("fresh");
    expect(server.saves).toEqual([]);
  });

  it("a choice whose save never landed (the page was left) wins, and is sent again", async () => {
    setPendingOnOpen("acc1", "last");
    await expect(bootOnOpen("acc1")).resolves.toBe("last");
    await vi.waitFor(() => expect(server.saves).toEqual(["last"]));
    await vi.waitFor(() => expect(readPendingOnOpen("acc1")).toBeNull());
  });

  it("another account's unsaved choice doesn't count", async () => {
    setPendingOnOpen("acc2", "last");
    await expect(bootOnOpen("acc1")).resolves.toBe("fresh");
  });
});
