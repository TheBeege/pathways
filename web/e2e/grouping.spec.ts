import { expect, test } from "@playwright/test";

test("pathways list groups, filters and sorts by completeness", async ({ page }) => {
  await page.goto("/pathways");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: /Building/ })).toBeVisible();

  // Retry until the page has hydrated and reacts to the select.
  await expect(async () => {
    await page.getByLabel("Group by").selectOption("compartment");
    await expect(page.getByRole("heading", { name: /Mitochondria/ })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page).toHaveURL(/group=compartment/);

  await page.getByLabel("Show").selectOption("complete");
  await expect(page.getByText(/^Showing \d+ of \d+ pathways\.$/)).toBeVisible();
  const pcts = await page.locator("li").getByText(/% complete$/).allTextContents();
  expect(pcts.length).toBeGreaterThan(0);
  expect(pcts.every((t) => t.startsWith("100%"))).toBe(true);

  await page.getByLabel("Show").selectOption("any");
  await page.getByLabel("Group by").selectOption("progress");
  await page.getByLabel("Sort by").selectOption("least");
  const first = await page.locator("li").getByText(/% complete$/).first().textContent();
  expect(parseInt(first ?? "100", 10)).toBeLessThan(25);

  // The URL keeps the view.
  await page.reload();
  await expect(page.getByLabel("Sort by")).toHaveValue("least");
  await expect(page.getByLabel("Group by")).toHaveValue("progress");
});

test("overview map regroups and dims by completeness", async ({ page }) => {
  await page.goto("/map");
  await page.waitForFunction(() => !!(window as unknown as { __overviewMap?: unknown }).__overviewMap);
  const groups = () =>
    page.evaluate(() =>
      (window as unknown as { __overviewMap: import("cytoscape").Core }).__overviewMap
        .nodes("[kind='category']")
        .map((n) => n.data("label") as string),
    );
  expect(await groups()).toContain("Building");

  await page.getByLabel("Group by").selectOption("network");
  await expect.poll(async () => (await groups()).some((g) => g.startsWith("Around "))).toBe(true);

  await page.getByLabel("Show").selectOption("complete");
  const dimmed = await page.evaluate(
    () => (window as unknown as { __overviewMap: import("cytoscape").Core }).__overviewMap.nodes("node.dimmed").length,
  );
  expect(dimmed).toBeGreaterThan(0);
  await expect(page.getByText(/^\d+ of \d+ pathways$/)).toBeVisible();
});
