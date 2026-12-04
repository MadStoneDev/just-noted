import { describe, expect, it } from "vitest";
import { sentryOptions, sentryRelease } from "./sentry-config";

describe("web Sentry config", () => {
  it("names the release by version and build", () => {
    expect(sentryRelease("0.1.0", "abc1234")).toBe("justnoted-web@0.1.0+abc1234");
  });
  it("sends no personal data and no traces", () => {
    const o = sentryOptions("https://k@o.ingest.sentry.io/1");
    expect(o.sendDefaultPii).toBe(false);
    expect(o.tracesSampleRate).toBe(0);
    expect(o.initialScope.tags).toHaveProperty("build");
  });
});
