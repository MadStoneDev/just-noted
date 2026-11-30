import { defineConfig } from "vitest/config";

// Pure modules only (no React Native imports). Screens are checked by tsc and
// on the phone.
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
