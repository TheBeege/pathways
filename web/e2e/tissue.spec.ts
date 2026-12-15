import { expect, test, type Page } from "@playwright/test";

// The bundled snapshot carries real Human Protein Atlas values for the core glycolysis enzymes in
// liver, skeletal muscle, heart muscle and kidney.
const PATHWAY = "/pathways/glycolysis-gluconeogenesis";

type Cy = { $id: (id: string) => { data: (k: string) => string | undefined; hasClass: (c: string) => boolean }; nodes: (s: string) => { length: number } };
const cy = (page: Page) => page.evaluate(() => !!(window as unknown as { __pathwayMap?: unknown }).__pathwayMap);
const colorOf = (page: Page, id: string) =>
  page.evaluate((id) => (window as unknown as { __pathwayMap: Cy }).__pathwayMap.$id(id).data("tx") ?? null, id);

test("the tissue API follows gene rules: highest isozyme for 'or'", async ({ request }) => {
  const res = await request.get(`/api/pathways/glycolysis-gluconeogenesis/tissue?tissue=liver&vs=${encodeURIComponent("skeletal muscle")}`);
  expect(res.ok()).toBeTruthy();
  const { levels } = await res.json();
  // Pyruvate kinase: PKLR in liver, PKM in muscle.
  expect(levels.liver.MAR04358).toEqual({ ntpm: 86.5, gene: "PKLR" });
  expect(levels["skeletal muscle"].MAR04358.gene).toBe("PKM");
  // Sedoheptulose bisphosphate aldolase is "ALDOC or ALDOB": liver uses ALDOB, muscle barely has either.
  expect(levels.liver.MAR04355.gene).toBe("ALDOB");
  expect(levels["skeletal muscle"].MAR04355).toEqual({ ntpm: 4.6, gene: "ALDOC" });
  expect((await request.get("/api/pathways/glycolysis-gluconeogenesis/tissue?tissue=brain-ish")).status()).toBe(400);
});

test("picking liver vs skeletal muscle recolors the glycolysis map, with a key", async ({ page }) => {
  await page.goto(PATHWAY);
  await expect.poll(() => cy(page)).toBe(true);
  await page.getByText("All reactions", { exact: true }).click();
  await page.getByTestId("tissue-picker").selectOption("liver");
  await expect(page).toHaveURL(/tissue=liver/);
  const legend = page.getByTestId("tissue-legend");
  await expect(legend).toContainText("Liver");
  await expect(legend).toContainText("barely made in this tissue (HPA RNA, nTPM < 1)");
  await expect.poll(() => colorOf(page, "r:MAR04355")).not.toBeNull();
  const liver = await colorOf(page, "r:MAR04355");

  await page.getByTestId("tissue-picker").selectOption("skeletal muscle");
  await expect(legend).toContainText("Skeletal muscle");
  await expect.poll(() => colorOf(page, "r:MAR04355")).not.toBe(liver);

  // Clicking a reaction says how much the tissue makes and which gene sets it.
  await page.evaluate(() => (window as unknown as { __pathwayMap: { $id: (id: string) => { emit: (e: string) => void } } }).__pathwayMap.$id("r:MAR04358").emit("tap"));
  await expect(page.getByTestId("tissue-level")).toContainText("Skeletal muscle: 3,778 nTPM, set by PKM");

  // Compare two tissues.
  await page.getByTestId("tissue-compare").selectOption("liver");
  await expect(page).toHaveURL(/vs=liver/);
  await expect(legend).toContainText("higher");
  await expect(page.getByTestId("tissue-level")).toContainText("Liver: 86.5 nTPM, set by PKLR");

  // Off clears the colors.
  await page.getByTestId("tissue-picker").selectOption("");
  await expect(legend).toHaveCount(0);
  await expect.poll(() => colorOf(page, "r:MAR04358")).toBeNull();
});

test("a shared link opens the map in that tissue", async ({ page }) => {
  await page.goto(`${PATHWAY}?tissue=kidney`);
  await expect(page.getByTestId("tissue-picker")).toHaveValue("kidney");
  await expect(page.getByTestId("tissue-legend")).toContainText("Kidney");
});

test("the gap board can show only gaps in reactions a tissue runs", async ({ page }) => {
  await page.goto("/gaps");
  const count = async () => Number((await page.getByText(/gaps? match\./).innerText()).replace(/[^\d]/g, ""));
  const all = await count();
  await page.getByLabel("Active in tissue").selectOption("liver");
  await expect(page).toHaveURL(/tissue=liver/);
  await expect(page.getByText(/Showing gaps in reactions liver can run/)).toBeVisible();
  const liver = await count();
  expect(liver).toBeGreaterThan(0);
  expect(liver).toBeLessThan(all);
});
