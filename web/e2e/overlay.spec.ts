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

test("overlay says what it merged, suggests near names and uses a background set", async ({ page }) => {
  await page.goto("/overlay");
  await page.getByLabel("Genes or metabolites").fill("HK2\t2.1\nPKM\t2.4\nL-lactate\t3.1\nHMDB0000190\t1\nATP\t1\n2-hydroxyglutarate");
  await page.getByRole("button", { name: "Map my data" }).click();
  await expect(page.getByText(/“HMDB0000190” and “L-lactate” are the same/)).toBeVisible();
  await expect(page.getByText(/Hub metabolites left out: ATP/)).toBeVisible();
  await expect(page.getByText(/No background set/)).toBeVisible();
  await expect(page.getByText(/Data: Human-GEM \d/)).toBeVisible();

  await page.getByRole("button", { name: "(S)-2-hydroxyglutarate" }).click();
  await expect(page.getByLabel("Genes or metabolites")).toHaveValue(/\(S\)-2-hydroxyglutarate/);

  await page.getByText("Background set (recommended)").click();
  await page.getByLabel("Background set").fill("HK1\nLDHA\npyruvate\ncitrate\nGAPDH\nENO1");
  await page.getByRole("button", { name: "Map my data" }).click();
  await expect(page.getByText(/from your background set \(6 of 6 lines matched/)).toBeVisible();
  await expect(page.getByText(/No background set/)).toHaveCount(0);
});
