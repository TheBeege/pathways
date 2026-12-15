import { expect, test } from "@playwright/test";

type Node = { id: () => string; data: (k: string) => unknown; hasClass: (c: string) => boolean; emit: (e: string) => void };
type Cy = { nodes: (s?: string) => Node[] & { length: number } };

const mapReady = () => {
  const cy = (window as unknown as { __pathwayMap?: Cy }).__pathwayMap;
  return !!cy && cy.nodes().length > 0;
};

test("Find on map steps through matches and selects each one", async ({ page }) => {
  await page.goto("/pathways/glycolysis-gluconeogenesis");
  await page.waitForFunction(mapReady);
  const box = page.getByRole("searchbox", { name: "Find on this map" });
  await box.fill("LDH");
  const count = page.getByTestId("map-search-count");
  // Lactate dehydrogenase is a side reaction, so the main-route view offers to draw it.
  await page.getByRole("button", { name: /more in side reactions not drawn/ }).click();
  await expect(count).toHaveText(/^1 of \d+$/);
  const total = Number((await count.textContent())!.split(" of ")[1]);
  expect(total).toBeGreaterThan(0);
  // The first match is selected and shown in the side panel.
  await expect(page.locator("aside").getByText(/LDH/).first()).toBeVisible();

  const current = () =>
    page.evaluate(() => {
      const cy = (window as unknown as { __pathwayMap: Cy }).__pathwayMap;
      return [...cy.nodes()].filter((n) => n.hasClass("match-current")).map((n) => n.id());
    });
  const first = await current();
  expect(first).toHaveLength(1);
  if (total > 1) {
    await box.press("Enter");
    await expect(count).toHaveText(`2 of ${total}`);
    expect(await current()).not.toEqual(first);
    await page.getByRole("button", { name: "Previous match" }).click();
    await expect(count).toHaveText(`1 of ${total}`);
  }
  await box.press("Escape");
  await expect(count).toHaveCount(0);
  const left = await page.evaluate(() => [...(window as unknown as { __pathwayMap: Cy }).__pathwayMap.nodes()].filter((n) => n.hasClass("match")).length);
  expect(left).toBe(0);
});

test("exits to neighbouring pathways are drawn and open the neighbour", async ({ page }) => {
  await page.goto("/pathways/glycolysis-gluconeogenesis");
  await page.waitForFunction(mapReady);
  const exits = page.getByTestId("map-exits").getByRole("link");
  await expect(exits.first()).toBeVisible();
  const n = await exits.count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(3);
  await page.getByRole("radio", { name: "All reactions" }).check({ force: true });
  await page.waitForFunction(() => {
    const cy = (window as unknown as { __pathwayMap?: Cy }).__pathwayMap;
    return !!cy && cy.nodes("[kind='exit']").length > 0;
  });
  const target = await page.evaluate(() => {
    const cy = (window as unknown as { __pathwayMap: Cy }).__pathwayMap;
    return String(cy.nodes("[kind='exit']")[0].data("pathway"));
  });
  // Tap the exit node as a click would.
  await page.evaluate(() => {
    const cy = (window as unknown as { __pathwayMap: Cy }).__pathwayMap;
    cy.nodes("[kind='exit']")[0].emit("tap");
  });
  await page.waitForURL(`**/pathways/${target}`);
});
