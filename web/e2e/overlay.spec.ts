import { expect, test } from "@playwright/test";

test("overlay a gene list, rank pathways and color the map", async ({ page }) => {
  await page.goto("/overlay");
  await page.getByRole("button", { name: "Load example" }).click();
  await page.getByRole("button", { name: "Map my data" }).click();
  await expect(page.getByText(/Matched \d+ genes and \d+ metabolites/)).toBeVisible();
  await page.getByRole("radio", { name: "All, ranked" }).click();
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

test("overlay results group pathways by area, download as TSV, and show a legend on the map", async ({ page }) => {
  await page.goto("/overlay");
  await page.getByRole("button", { name: "Load example" }).click();
  await page.getByRole("button", { name: "Map my data" }).click();
  const area = page.locator("summary", { hasText: "Energy & central carbon" });
  await expect(area).toBeVisible();
  await expect(area).toContainText(/\d+ of \d+ genes and metabolites/);
  await expect(area).toContainText(/best q/);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download results (TSV)" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^pathways-overlay-example-warburg-shift-\d{4}-\d{2}-\d{2}\.tsv$/);

  await page.getByRole("radio", { name: "All, ranked" }).click();
  await expect(page.getByRole("table")).toHaveCount(1);
  await page.getByRole("table").getByRole("link", { name: /Glycolysis/ }).click();
  const legend = page.getByTestId("overlay-legend");
  await expect(legend).toContainText(/lowest −1\.60, highest \+3\.10/);
  await expect(legend).toContainText("in your list, no value");
  await expect(legend).toContainText("uncolored: not in your list");
});

test("compare two lists on the overlay page and the map", async ({ page }) => {
  await page.goto("/overlay");
  await page.getByRole("radio", { name: "Compare two lists" }).click();
  await page.getByRole("button", { name: "Load example" }).click();
  await page.getByRole("button", { name: "Compare lists" }).click();
  await expect(page.getByRole("heading", { name: /^In both \(\d+\)/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Only in Tumor \(\d+\)/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Only in Normal \(\d+\)/ })).toBeVisible();
  await expect(page.getByText(/2 in both/)).toBeVisible(); // GAPDH and PKM

  await page.getByRole("table").getByRole("link", { name: /Glycolysis/ }).first().click();
  const legend = page.getByTestId("overlay-legend");
  await expect(legend).toContainText("only in Tumor");
  await expect(legend).toContainText("only in Normal");
  await expect(legend).toContainText("in both");
});

test("several samples get a stepper on the map", async ({ page }) => {
  await page.goto("/overlay");
  await page
    .getByLabel("Genes or metabolites")
    .fill("gene\t0h\t6h\t24h\nHK2\t0.1\t1.2\t2.5\nPKM\t0\t0.8\t2.0\nLDHA\t-0.2\t1.5\t3.0\nENO1\t0.3\t\t1.1");
  await page.getByRole("button", { name: "Map my data" }).click();
  await expect(page.getByText(/3 samples \(0h, 6h, 24h\)/)).toBeVisible();
  await page.getByRole("radio", { name: "All, ranked" }).click();
  await page.getByRole("table").getByRole("link", { name: /Glycolysis/ }).click();

  const stepper = page.getByRole("group", { name: "Sample shown on the map" });
  await expect(stepper).toContainText("0h (1 of 3)");
  await page.getByRole("button", { name: "Next sample" }).click();
  await expect(stepper).toContainText("6h (2 of 3)");
  await expect(page.getByTestId("overlay-legend")).toContainText(/6h: lowest \+0\.80, highest \+1\.50/);
  await page.getByRole("button", { name: "Previous sample" }).click();
  await page.getByRole("button", { name: "Previous sample" }).click();
  await expect(stepper).toContainText("24h (3 of 3)");
});

test("a share link is opt-in, opens the same list, and can be deleted", async ({ page }) => {
  await page.goto("/overlay");
  await page.getByLabel("Genes or metabolites").fill("HK2\t2.1\nPKM\t2.4\nL-lactate\t3.1");
  await page.getByLabel("Name (optional)").fill("Shared test");
  await page.getByRole("button", { name: "Map my data" }).click();
  await expect(page.getByText(/A link stores what you pasted/)).toBeVisible();
  await page.getByRole("button", { name: "Create a share link" }).click();
  const url = await page.getByLabel("Share link").inputValue();
  expect(url).toMatch(/\/overlay\?share=[A-Za-z0-9_-]+$/);

  const other = await page.context().newPage();
  await other.goto(url);
  await expect(other.getByText(/Shared with a link: Shared test/)).toBeVisible();
  await expect(other.getByLabel("Genes or metabolites")).toHaveValue(/PKM\t2\.4/);

  await page.getByRole("button", { name: "Delete link" }).click();
  await expect(page.getByText(/Link deleted/)).toBeVisible();
  await other.reload();
  await expect(other.getByText(/expired or was deleted/)).toBeVisible();
});

test("reaction fluxes draw as arrow thickness, pointing the way they run", async ({ page }) => {
  await page.goto("/overlay");
  await page.getByRole("button", { name: "Load flux example" }).click();
  await page.getByRole("button", { name: "Map my data" }).click();
  await expect(page.getByRole("status").getByText(/and 12\s+reactions/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pathways with your reactions" })).toBeVisible();
  await page.getByRole("link", { name: "Glycolysis / Gluconeogenesis" }).first().click();

  const legend = page.getByTestId("flux-legend");
  await expect(legend).toContainText("fluxes from −2.00 to +2.00");
  await expect(legend).toContainText("negative = backwards");
  await page.waitForFunction(() => {
    const cy = (window as unknown as { __pathwayMap?: { edges: (s: string) => { length: number } } }).__pathwayMap;
    return !!cy && cy.edges(".flux").length > 0;
  });
  const edges = await page.evaluate(() => {
    type E = { data: (k: string) => unknown; hasClass: (c: string) => boolean };
    const cy = (window as unknown as { __pathwayMap: { edges: (s?: string) => E[] & { map: <T>(f: (e: E) => T) => T[] } } }).__pathwayMap;
    const pick = (id: string) =>
      cy.edges().filter((e: E) => e.data("reaction") === id).map((e: E) => ({
        w: Number(e.data("fw") ?? 0),
        fwd: e.hasClass("flux-fwd"),
        rev: e.hasClass("flux-rev"),
        flipped: e.data("flipped") === 1,
        zero: e.hasClass("flux-zero"),
      }));
    return { pgk: pick("MAR04368"), hex: pick("MAR04394"), gapd: pick("MAR04373"), g6pp: pick("MAR04521"), none: cy.edges(".flux-none").length };
  });
  // PGK (flux 2) is drawn thicker than hexokinase (flux 1).
  expect(edges.pgk[0].w).toBeGreaterThan(edges.hex[0].w);
  // GAPD is written 1,3-BPG → GAP in Human-GEM, so its negative flux runs against the model's direction:
  // the arrowhead sits at the drawn source, unless the map already turned the reaction around.
  for (const e of edges.gapd) {
    expect(e.rev).toBe(!e.flipped);
    expect(e.fwd).toBe(e.flipped);
  }
  for (const e of edges.g6pp) expect(e.zero).toBe(true);
  expect(edges.none).toBeGreaterThan(0);
  await page.screenshot({ path: "test-results/flux-map.png" });
});
