import { expect, test } from "@playwright/test";

test("gene, reaction and pathway pages show linked diseases from UniProt", async ({ page }) => {
  // LDHA: UniProt links it to glycogen storage disease 11.
  await page.goto("/genes/ENSG00000134333");
  const genes = page.locator("#diseases");
  await expect(genes.getByRole("heading", { name: /Linked diseases/ })).toBeVisible();
  await expect(genes.getByText("Glycogen storage disease 11 (GSD11)")).toBeVisible();
  await expect(genes.getByRole("link", { name: /OMIM/ })).toHaveAttribute("href", "https://omim.org/entry/612933");
  await expect(genes.getByText(/exertional myoglobinuria/)).toBeVisible();
  await expect(genes.getByText(/CC BY 4\.0/)).toBeVisible();

  // A reaction LDHA catalyzes lists the disease and says it comes through LDHA.
  await page.goto("/reactions/MAR04388");
  const rx = page.locator("#diseases");
  await expect(rx.getByRole("heading", { name: /Diseases linked to its enzymes/ })).toBeVisible();
  await expect(rx.getByRole("listitem").filter({ hasText: "Glycogen storage disease 11" })).toContainText("via LDHA");
  await rx.getByRole("link", { name: "LDHA" }).click();
  await expect(page).toHaveURL(/\/genes\/ENSG00000134333/);

  // The pathway page counts reactions with a disease-linked enzyme.
  await page.goto("/pathways/glycolysis-gluconeogenesis");
  await expect(page.getByTestId("disease-reactions")).toHaveText(/^\d+ reactions? (has an enzyme|have enzymes) linked to a disease$/);

  // The map can ring those reactions.
  await page.waitForFunction(() => {
    const cy = (window as unknown as { __pathwayMap?: { nodes: () => { length: number } } }).__pathwayMap;
    return !!cy && cy.nodes().length > 0;
  });
  const ringed = () =>
    page.evaluate(() => {
      const cy = (window as unknown as { __pathwayMap: { nodes: (s: string) => { length: number } } }).__pathwayMap;
      return cy.nodes("node.disease").length;
    });
  expect(await ringed()).toBe(0);
  await page.getByLabel(/Outline disease-linked reactions/).check();
  await expect.poll(ringed).toBeGreaterThan(0);
});
