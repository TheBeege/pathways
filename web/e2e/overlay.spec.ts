import { expect, test } from "@playwright/test";

test("overlay a gene list, rank pathways and color the map", async ({ page }) => {
  await page.goto("/overlay");
  await page.getByRole("button", { name: "Load example" }).click();
  await page.getByRole("button", { name: "Map my data" }).click();
  await expect(page.getByText(/Matched \d+ genes and \d+ metabolites/)).toBeVisible();
  const top = page.getByRole("table").getByRole("link").first();
  await expect(top).toContainText(/Glycolysis|Tricarboxylic|Pyruvate/i);

  await page.getByRole("table").getByRole("link", { name: /Glycolysis/ }).click();
  await expect(page.getByText(/Example: Warburg shift: \d+ hits here/)).toBeVisible();
  await page.screenshot({ path: "test-results/overlay-map.png" });
});
