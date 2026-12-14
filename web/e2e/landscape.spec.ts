import { expect, test } from "@playwright/test";

test("funding view: overview, area detail, briefing, CSV and portfolio comparison", async ({ page, request }) => {
  await page.goto("/landscape");
  await expect(page.getByRole("heading", { level: 1, name: "Where human metabolism is still unknown" })).toBeVisible();
  // Every headline figure has a denominator.
  await expect(page.getByText(/Of [\d,]+ known chemical steps in human metabolism, [\d,]+ \(\d+%\) have no known human enzyme/)).toBeVisible();
  await expect(page.getByText("How to read these numbers")).toBeVisible();

  // Switch the importance measure; the chart and its table follow.
  await page.getByRole("link", { name: "Size" }).click();
  await expect(page).toHaveURL(/signal=genes/);
  await page.getByText("Show the figures as a table").click();
  await expect(page.getByRole("columnheader", { name: "Genes involved" })).toBeVisible();

  // Open an area.
  await page.getByRole("link", { name: /Lipids & steroids/ }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Lipids & steroids" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What it would take to close the gaps" })).toBeVisible();
  await expect(page.getByRole("cell", { name: /New lab work/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who works on this" })).toBeVisible();

  // Briefing for that area carries its caveats and source.
  await page.getByRole("link", { name: "Make a briefing for this area" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lipids & steroids: what is still unknown" })).toBeVisible();
  await expect(page.getByText(/Source: Pathways/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Caveats" })).toBeVisible();

  const csv = await request.get("/api/landscape?format=csv&by=area");
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const body = await csv.text();
  expect(body).toContain("area_id,name,area,steps");
  expect(body).toMatch(/^# .*not everything that is known/m);

  await page.goto("/landscape/compare");
  await page.getByLabel("Genes, papers or grant abstracts").fill("We study HK2 and LDHA in tumours.");
  await page.getByRole("button", { name: "Compare with the gaps" }).click();
  await expect(page.getByRole("heading", { name: "Where your items land" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "HK2" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Carbohydrates" }).first()).toBeVisible();
});
