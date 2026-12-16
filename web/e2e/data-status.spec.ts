import { expect, test } from "@playwright/test";

test("data status lists each source with its loaded release and how syncs treat community work", async ({ page }) => {
  await page.goto("/data");
  await expect(page.getByRole("heading", { level: 1, name: "Data status" })).toBeVisible();
  const humanGem = page.locator('tr[data-source="human-gem"]');
  await expect(humanGem).toContainText("Human-GEM");
  await expect(page.getByRole("heading", { name: "How a sync treats community work" })).toBeVisible();
  await expect(page.getByRole("link", { name: /sync conflict/i })).toHaveAttribute("href", "/review?tab=conflicts");
});

test("the review queue has a sync conflicts tab", async ({ page }) => {
  await page.goto("/review?tab=conflicts");
  await expect(page.getByRole("link", { name: /^Sync conflicts/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "How syncing works" })).toHaveAttribute("href", "/data");
});
