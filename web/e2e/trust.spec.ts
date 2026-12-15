import { expect, test } from "@playwright/test";

// The demo snapshot has no paper details from Europe PMC, so cited reactions show as "Cited"
// (papers we can't classify yet). The strong/moderate rules are tested in importers/tests/test_evidence_type.py.

test("reaction page says how sure we are and what each citation is", async ({ page }) => {
  await page.goto("/reactions/MAR04388");
  const line = page.getByTestId("trust-line");
  await expect(line).toContainText("Cited: 4 papers");
  await expect(line).toContainText("Of 4 cited papers: 4 not yet classified");
  await expect(page.locator("#evidence li").first()).toContainText("Not yet classified");
  // The header badge links to the evidence.
  await page.locator('a[href="#evidence"] [data-trust="cited"]').click();
  await expect(page).toHaveURL(/#evidence$/);
});

test("a reaction with no paper is inferred from the model", async ({ page }) => {
  await page.goto("/reactions/MAR00002");
  await expect(page.getByTestId("trust-line")).toContainText("Inferred from the model");
  await expect(page.getByTestId("trust-line")).toContainText("No paper is attached");
});

test("pathway page shows the share of reactions at each level, with counts", async ({ page }) => {
  await page.goto("/pathways/glycolysis-gluconeogenesis");
  const summary = page.getByTestId("trust-summary");
  await expect(summary).toBeVisible();
  for (const label of ["Strong", "Moderate", "Cited", "Inferred"]) await expect(summary).toContainText(label);
  await expect(summary).toContainText(/\d+ of \d+ \(\d+%\)/);
  // Each reaction row carries its level too.
  await expect(page.locator("#reactions tbody tr").first().locator("[data-trust]")).toBeVisible();
});

test("evidence download includes the evidence type and ECO term", async ({ request }) => {
  const res = await request.get("/api/export/evidence.tsv");
  expect(res.ok()).toBeTruthy();
  const header = (await res.text()).split("\n")[0];
  expect(header).toContain("evidence_type\teco_id");
});
