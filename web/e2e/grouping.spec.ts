import { expect, test } from "@playwright/test";

test("pathways list is one sorted list with multi-select filters", async ({ page }) => {
  await page.goto("/pathways");
  await page.waitForLoadState("networkidle");
  const total = Number((await page.getByText(/^Showing \d+ of \d+ pathways\.$/).textContent())?.match(/of (\d+)/)?.[1]);
  const showing = async () =>
    Number((await page.getByText(/^Showing \d+ of \d+ pathways\.$/).textContent())?.match(/Showing (\d+)/)?.[1]);
  expect(await showing()).toBe(total);
  // No group headings: the list is sorted as a whole.
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);

  const types = page.getByRole("group", { name: "Molecule type" });
  // Retry until the page has hydrated and reacts to the filter.
  await expect(async () => {
    await types.getByText(/^Lipids/).click();
    await expect(page).toHaveURL(/type=lipid/, { timeout: 1000 });
  }).toPass();
  const lipids = await showing();
  expect(lipids).toBeLessThan(total);

  // A second value in the same filter widens the list.
  await types.getByText(/^Carbohydrates/).click();
  expect(await showing()).toBeGreaterThan(lipids);
  await expect(page).toHaveURL(/type=lipid%2Ccarbohydrate|type=lipid,carbohydrate/);

  // Another filter narrows it.
  const both = await showing();
  await page.getByRole("group", { name: "Where in the cell" }).getByText(/^Mitochondria/).click();
  expect(await showing()).toBeLessThan(both);

  // Sorting applies across the whole filtered list.
  await page.getByRole("button", { name: "Clear all filters" }).click();
  expect(await showing()).toBe(total);
  await page.getByRole("group", { name: "Completeness" }).getByText(/^Under 25%/).click();
  await page.getByRole("group", { name: "Completeness" }).getByText(/^25–49%/).click();
  await page.getByLabel("Sort by").selectOption("least");
  const pcts = (await page.locator("main li").getByText(/% complete$/).allTextContents()).map((t) => parseInt(t, 10));
  expect(pcts.length).toBeGreaterThan(1);
  expect(pcts.every((v) => v < 50)).toBe(true);
  expect([...pcts].sort((a, b) => a - b)).toEqual(pcts);

  // The URL keeps the view.
  await page.reload();
  await expect(page.getByLabel("Sort by")).toHaveValue("least");
  await expect(page.getByRole("group", { name: "Completeness" }).getByRole("checkbox", { checked: true })).toHaveCount(2);

  // Older links still work.
  await page.goto("/pathways?group=compartment&show=complete");
  const all = await page.locator("main li").getByText(/% complete$/).allTextContents();
  expect(all.length).toBeGreaterThan(0);
  expect(all.every((t) => t.startsWith("100%"))).toBe(true);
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
  // Grouped by molecule type by default, like the classic metabolic maps.
  expect(await groups()).toContain("Lipids & steroids");
  // Groups are joined by right-angled bundled lines, and a pathway's own links stay hidden until pointed at.
  const shownLinks = () =>
    page.evaluate(() => (window as unknown as { __overviewMap: import("cytoscape").Core }).__overviewMap.edges("[kind='link'].shown").length);
  expect(
    await page.evaluate(() => (window as unknown as { __overviewMap: import("cytoscape").Core }).__overviewMap.edges("[kind='bundle']").length),
  ).toBeGreaterThan(0);
  expect(await shownLinks()).toBe(0);
  await page.evaluate(() => {
    const cy = (window as unknown as { __overviewMap: import("cytoscape").Core }).__overviewMap;
    cy.nodes("[kind='pathway']").filter((n) => n.connectedEdges("[kind='link']").length > 0)[0].emit("mouseover");
  });
  expect(await shownLinks()).toBeGreaterThan(0);

  await page.getByLabel("Group by").selectOption("process");
  await expect.poll(groups).toContain("Building");

  await page.getByLabel("Group by").selectOption("network");
  await expect.poll(async () => (await groups()).some((g) => g.startsWith("Around "))).toBe(true);

  await page.getByLabel("Show").selectOption("complete");
  const dimmed = await page.evaluate(
    () => (window as unknown as { __overviewMap: import("cytoscape").Core }).__overviewMap.nodes("node.dimmed").length,
  );
  expect(dimmed).toBeGreaterThan(0);
  await expect(page.getByText(/^\d+ of \d+ pathways$/)).toBeVisible();
});
