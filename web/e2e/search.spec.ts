import { expect, test } from "@playwright/test";

type Hit = { type: string; label: string; exact?: boolean };
const searchFor = async (request: import("@playwright/test").APIRequestContext, q: string): Promise<Hit[]> =>
  ((await (await request.get(`/api/search?q=${encodeURIComponent(q)}&limit=5`)).json()) as { results: Hit[] }).results;

test("search finds common spellings and identifiers", async ({ request }) => {
  // Punctuation in gene symbols, acid names, and case-insensitive or bare identifiers.
  expect((await searchFor(request, "LDH-A"))[0]).toMatchObject({ type: "gene", label: "LDHA", exact: true });
  expect((await searchFor(request, "L-lactic acid"))[0]).toMatchObject({ label: "L-lactate", exact: true });
  expect((await searchFor(request, "pyruvic acid")).find((h) => h.exact)).toMatchObject({ label: "pyruvate" });
  expect((await searchFor(request, "chebi:422"))[0]).toMatchObject({ label: "L-lactate" });
  expect((await searchFor(request, "hmdb0000190"))[0]).toMatchObject({ label: "L-lactate" });
  expect((await searchFor(request, "23444"))[0]).toMatchObject({ type: "reaction", exact: true });
});

test("a metabolite name leads with the metabolite, and same-name reactions show their compartment", async ({
  page,
}) => {
  await page.goto("/search?q=lactate");
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Metabolites");
  await page.goto("/search?q=RHEA:23444");
  await expect(page.getByText(/EC 1\.1\.1\.27 · Cytosol/)).toBeVisible();
  await expect(page.getByText(/EC 1\.1\.1\.27 · Mitochondria/)).toBeVisible();
});

test("a gene symbol search also lists the reactions its enzyme catalyses", async ({ page }) => {
  await page.goto("/search?q=LDHA");
  await expect(page.getByRole("heading", { level: 2, name: "Reactions" })).toBeVisible();
  await expect(page.getByText(/Catalysed by LDHA/).first()).toBeVisible();
});
