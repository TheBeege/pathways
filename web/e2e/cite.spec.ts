import { expect, test } from "@playwright/test";

test("how to cite page covers the site, releases and every source", async ({ page }) => {
  await page.goto("/cite");
  await expect(page.getByRole("heading", { level: 1, name: "How to cite" })).toBeVisible();
  for (const name of ["Human-GEM (Human2)", "UniProt", "Human Protein Atlas", "Reactome", "HGNC", "Europe PMC", "NCBI Gene", "Rhea", "ChEBI"]) {
    await expect(page.getByRole("heading", { level: 3, name })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "doi:10.1073/pnas.2516511123" })).toHaveAttribute("href", "https://doi.org/10.1073/pnas.2516511123");
  await expect(page.getByTestId("release-doi")).toContainText(/Zenodo/);
  await expect(page.getByTestId("citation-text")).toContainText(/Data version: Human-GEM /);
});

test("pathway pages have a Cite this box with BibTeX and RIS", async ({ page }) => {
  await page.goto("/pathways/glycolysis-gluconeogenesis#cite");
  const box = page.getByTestId("cite-this");
  const text = box.getByTestId("citation-text");
  const today = new Date().toISOString().slice(0, 10);
  await expect(text).toContainText("[pathway glycolysis-gluconeogenesis]");
  await expect(text).toContainText(`(accessed ${today})`);
  await box.getByRole("button", { name: "BibTeX" }).click();
  await expect(text).toContainText(/@misc\{pathways-glycolysis-gluconeogenesis-\d{4},/);
  await expect(text).toContainText(`urldate = {${today}}`);
  await box.getByRole("button", { name: "RIS" }).click();
  await expect(text).toContainText("TY  - ELEC");
  const download = page.waitForEvent("download");
  await box.getByRole("button", { name: "Download .ris" }).click();
  expect((await download).suggestedFilename()).toMatch(/^pathways-glycolysis-gluconeogenesis-\d{4}\.ris$/);
});

test("reaction pages have a Cite this box", async ({ page }) => {
  await page.goto("/reactions/MAR04394");
  const text = page.getByTestId("cite-this").getByTestId("citation-text");
  await expect(text).toContainText("[reaction MAR04394]");
  await expect(text).toContainText(/\/reactions\/MAR04394/);
});
