import { test, expect } from "@playwright/test";

// Store requirements: the terms page (a marked placeholder until the real terms
// are supplied) and the public account-deletion page, both reachable signed out.
test.describe("legal pages (signed out)", () => {
  test("/terms renders and is marked as a placeholder", async ({ page }) => {
    await page.goto("/terms");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Terms of Service");
    await expect(page.getByTestId("terms-placeholder")).toBeVisible();
    await expect(page.getByRole("link", { name: "Terms" }).last()).toHaveAttribute("href", "/terms");
  });

  test("/delete-account explains the app, the website and email routes", async ({ page }) => {
    await page.goto("/delete-account");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Delete your JustNoted account");
    await expect(page.getByRole("heading", { name: "In the app" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Without signing in" })).toBeVisible();
    await expect(page.getByRole("link", { name: "privacy@justnoted.app" })).toHaveAttribute("href", /^mailto:privacy@justnoted\.app/);
    await expect(page.getByText(/App Store or Google Play\s+isn.t/)).toBeVisible();
  });
});
