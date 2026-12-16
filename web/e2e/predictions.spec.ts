import { expect, test } from "@playwright/test";

test("the methods page explains each method, its licences and its accuracy", async ({ page }) => {
  await page.goto("/predictions/methods");
  await expect(page.getByRole("heading", { name: "How the predictions are made" })).toBeVisible();
  await expect(page.getByText("A prediction is never a claim")).toBeVisible();
  await expect(page.getByText("Nothing predicted can reach Human-GEM")).toBeVisible();

  for (const id of ["citation_hint", "reaction_similarity", "missing_step", "unassigned_enzyme"]) {
    await expect(page.locator(`#${id}`)).toBeVisible();
  }

  const method = page.locator("#citation_hint");
  await expect(method.getByRole("heading", { name: "Citation hints from UniProt" })).toBeVisible();
  await expect(method.getByText("What it does")).toBeVisible();
  await expect(method.getByText("Where it goes wrong")).toBeVisible();
  await expect(method.getByRole("link", { name: "UniProt" })).toHaveAttribute("href", "https://www.uniprot.org");
  await expect(method.getByText("CC BY 4.0").first()).toBeVisible();
});

test("the predictions page is reachable from the gap list and says what a prediction is not", async ({ page }) => {
  await page.goto("/gaps");
  await page.getByRole("link", { name: "What the system guesses might fill a gap" }).click();
  await expect(page).toHaveURL(/\/predictions$/);
  await expect(page.getByRole("heading", { name: "Predictions", exact: true })).toBeVisible();
  await expect(page.getByText("None of this is evidence")).toBeVisible();
  await page.getByRole("link", { name: "those numbers are published" }).click();
  await expect(page).toHaveURL(/\/predictions\/methods$/);
});

test("the API ships the disclaimer and every method's description", async ({ request }) => {
  const res = await request.get("/api/predictions");
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as {
    disclaimer: string;
    rows: unknown[];
    methods: { id: string; how: string; limits: string; sources: { licence: string }[]; accuracy: unknown[] }[];
  };
  expect(body.disclaimer).toContain("not claims");
  const citation = body.methods.find((m) => m.id === "citation_hint");
  expect(citation?.how).toContain("Rhea");
  expect(citation?.limits.length).toBeGreaterThan(20);
  expect(citation?.sources.every((s) => s.licence.length > 0)).toBeTruthy();
  expect(Array.isArray(citation?.accuracy)).toBeTruthy();
});
