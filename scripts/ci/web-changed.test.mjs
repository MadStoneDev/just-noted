import { describe, expect, it } from "vitest";
import { webChanged } from "./web-changed.mjs";

describe("deploy guard: does a push change the web?", () => {
  it("app-only, docs-only and E2E-only pushes don't", () => {
    expect(webChanged(["apps/mobile/src/app/index.tsx", "apps/mobile/CHANGELOG.md", "docs/mobile/PLAN.md", "e2e/x.spec.ts"])).toBe(false);
  });
  it("any web file does, even with app commits on top", () => {
    expect(webChanged(["apps/mobile/build-number.json", "src/app/terms/page.tsx"])).toBe(true);
    expect(webChanged(["packages/core/src/index.ts"])).toBe(true);
    expect(webChanged(["package-lock.json"])).toBe(true);
  });
});
