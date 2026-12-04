import { describe, expect, it } from "vitest";
import { appRelease, appSentryOptions } from "./sentry-rules";

describe("app Sentry options", () => {
  it("attaches the version and build", () => {
    expect(appRelease("com.madstonedev.justnoted", "0.5.2", 8)).toBe("com.madstonedev.justnoted@0.5.2+8");
    const o = appSentryOptions({ dsn: "x", bundleId: "b", version: "0.5.2", build: 8, variant: "prod", commit: "abc", dev: false });
    expect(o.dist).toBe("8");
    expect(o.environment).toBe("production");
    expect(o.initialScope.tags).toEqual({ version: "0.5.2", build: "8", commit: "abc" });
  });
  it("sends no personal data", () => {
    expect(appSentryOptions({ dsn: "x", bundleId: "b", dev: true }).sendDefaultPii).toBe(false);
  });
});
