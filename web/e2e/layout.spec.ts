import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

test("a curator saves a hand-arranged layout that everyone sees", async ({ browser }) => {
  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto("/pathways/glycolysis-gluconeogenesis");
  // Layouts are arranged for the full map, not the main route.
  await cora.getByRole("group", { name: "How much to draw" }).getByText("All reactions").click();
  await cora.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cy = (window as any).__pathwayMap;
    return !!cy && cy.nodes("[kind='reaction']").length > 10;
  });
  const moved = await cora.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cy = (window as any).__pathwayMap;
    const node = cy.nodes("[kind='molecule']").first();
    node.position({ x: 4321, y: -1234 });
    node.emit("dragfree");
    return node.id();
  });
  await cora.getByRole("button", { name: "Save layout" }).click();
  await expect(cora.getByText("Layout saved for everyone.")).toBeVisible();

  const page = await (await browser.newContext()).newPage();
  await page.goto("/pathways/glycolysis-gluconeogenesis");
  await expect(page.getByText(/Layout arranged by Cora/)).toBeVisible();
  await page.waitForFunction(() => !!(window as never as { __pathwayMap?: unknown }).__pathwayMap);
  const pos = await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (id) => (window as any).__pathwayMap.getElementById(id).position(),
    moved,
  );
  expect(pos).toEqual({ x: 4321, y: -1234 });

  // Reset so the test leaves no trace.
  await cora.reload();
  await cora.getByRole("button", { name: "Reset layout" }).click();
  await expect(cora.getByText("Layout reset to automatic.")).toBeVisible();
});
