import { describe, expect, it } from "vitest";
import { versionLine } from "./app-info";

describe("Settings › About version line", () => {
  it("version, build and commit", () => {
    expect(versionLine({ version: "0.4.0", build: 7, commit: "abc1234" })).toBe("Version 0.4.0 (build 7) · commit abc1234");
    expect(versionLine({ version: "0.4.1", build: 8, commit: "abc1234+" })).toBe("Version 0.4.1 (build 8) · commit abc1234+");
    expect(versionLine({ version: "0.4.0" })).toBe("Version 0.4.0");
    expect(versionLine({})).toBe("Version ?");
  });
});
