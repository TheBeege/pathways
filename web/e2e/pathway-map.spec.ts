import { expect, test } from "@playwright/test";

type Cy = {
  nodes: (s?: string) => { length: number; filter: (f: (n: { visible: () => boolean }) => boolean) => { length: number } };
  edges: () => { length: number };
};

test("the pathway map draws metabolites, cofactor notes and split hubs, and downloads as PNG", async ({ page }) => {
  await page.goto("/pathways/pyruvate-metabolism");
  const reactions = () =>
    page.evaluate(() => (window as unknown as { __pathwayMap?: Cy }).__pathwayMap?.nodes("[kind='reaction']").length ?? 0);
  await expect.poll(reactions).toBeGreaterThan(0);
  // It opens on the main route; hubs repeat only on the full map.
  const onRoute = await reactions();
  await page.getByRole("group", { name: "How much to draw" }).getByText("All reactions").click();
  await expect.poll(reactions).toBeGreaterThan(onRoute);
  const stats = await page.evaluate(() => {
    const cy = (window as unknown as { __pathwayMap: Cy & { nodes: (s?: string) => never } }).__pathwayMap as unknown as {
      nodes: (s?: string) => Array<{ visible: () => boolean; data: (k: string) => unknown }> & { length: number };
    };
    const mols = cy.nodes("[kind='molecule']");
    const rxns = cy.nodes("[kind='reaction']");
    return {
      molecules: mols.length,
      visibleMolecules: [...mols].filter((n) => n.visible()).length,
      sideNotes: [...rxns].filter((n) => String(n.data("label")).includes("→")).length,
      copies: [...mols].filter((n) => Number(n.data("copies")) > 0).length,
    };
  });
  expect(stats.molecules).toBeGreaterThan(10);
  expect(stats.visibleMolecules).toBe(stats.molecules);
  expect(stats.sideNotes).toBeGreaterThan(5); // e.g. "NAD+ → NADH" beside dehydrogenases
  expect(stats.copies).toBeGreaterThan(0); // methylglyoxal is drawn beside each of its reactions

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG" }).click();
  expect((await download).suggestedFilename()).toBe("pyruvate-metabolism.png");
});
