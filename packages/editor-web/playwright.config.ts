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
    // Not installable without root here: run them in Playwright's image, e.g.
    //   docker run --rm --network host -u $(id -u):$(id -g) -e HOME=/tmp -e PW_WEBKIT=1 \
    //     -v $PWD:/repo -w /repo/packages/editor-web mcr.microsoft.com/playwright:v1.65.0-noble \
    //     npx playwright test --project=ipad --project=webkit
    ...(process.env.PW_WEBKIT === "1"
      ? [
          { name: "webkit", use: { ...devices["iPhone 15"] } },
          { name: "ipad", use: { ...devices["iPad (gen 7)"] } },
        ]
      : []),
  ],
});
