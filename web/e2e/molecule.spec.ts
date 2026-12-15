import { expect, test } from "@playwright/test";

test("long reaction lists on a metabolite page are grouped by pathway and collapsed", async ({ page }) => {
  await page.goto("/molecules/MAM02819"); // pyruvate: 60+ reactions make it
  await expect(page.getByText(/reactions in \d+ pathways/).first()).toBeVisible();
  const group = page.locator("main details").filter({ hasText: "Transport reactions" }).first();
  await expect(group).not.toHaveAttribute("open", "");
  await group.locator("summary").click();
  await expect(group.getByRole("link", { name: /transport of pyruvate/ }).first()).toBeVisible();
});
