import { expect, test } from "@playwright/test";

test("long reaction lists on a metabolite page are grouped by pathway and collapsed", async ({ page }) => {
  await page.goto("/molecules/MAM02819"); // pyruvate: 60+ reactions make it
  await expect(page.getByText(/reactions in \d+ pathways/).first()).toBeVisible();
  const group = page.locator("main details").filter({ hasText: "Transport reactions" }).first();
  await expect(group).not.toHaveAttribute("open", "");
  await group.locator("summary").click();
  await expect(group.getByRole("link", { name: /transport of pyruvate/ }).first()).toBeVisible();
});

test("abbreviated metabolites show their full name, with the abbreviation as a tooltip", async ({ page }) => {
  await page.goto("/reactions/MAR04222"); // kynurenine-oxoglutarate transaminase (AKG)
  const akg = page.locator("main abbr[title^='AKG:']").first();
  await expect(akg).toHaveText("2-oxoglutarate");
  await page.goto("/molecules/MAM01306");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2-oxoglutarate");
  await expect(page.getByText("Written “AKG” in Human-GEM")).toBeVisible();
});
