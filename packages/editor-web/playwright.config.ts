import { defineConfig, devices } from "@playwright/test";

// Unit-level browser tests for the built WebView editor (no app server).
export default defineConfig({
  testDir: "./test",
  testMatch: /.*\.spec\.ts/,
  timeout: 30_000,
  reporter: [["list"]],
  // Chromium = the Android System WebView engine. WebKit (iOS) needs the
  // system libraries `npx playwright install-deps webkit` installs (sudo):
  // set PW_WEBKIT=1 once they're there.
  projects: [
    { name: "chromium", use: { ...devices["Pixel 7"] } },
    ...(process.env.PW_WEBKIT === "1" ? [{ name: "webkit", use: { ...devices["iPhone 15"] } }] : []),
  ],
});
