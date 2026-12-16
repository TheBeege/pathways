import { expect, test } from "@playwright/test";

const matching = async (page: import("@playwright/test").Page) =>
  Number(((await page.getByText(/gaps? match\.$/).textContent()) ?? "").replace(/[^\d]/g, ""));

test("gaps page filters combine, show counts and live in the URL", async ({ page }) => {
  await page.goto("/gaps");
  const all = await matching(page);
  expect(all).toBeGreaterThan(100);
  // Already-fixed gaps are hidden by default.
  const status = page.getByRole("group", { name: "Status" });
  await expect(status.getByRole("checkbox", { checked: true })).toHaveCount(3);

  const types = page.getByRole("group", { name: "Gap type" });
  await expect(async () => {
    await types.getByText(/^No known enzyme/).click();
    await expect(page).toHaveURL(/type=orphan_reaction/, { timeout: 1000 });
  }).toPass();
  await expect.poll(() => matching(page)).toBeLessThan(all);
  const orphans = await matching(page);
  // The count on a chip is what ticking it would show.
  const dead = types.getByText(/^Dead-end metabolite/);
  const deadCount = Number(((await dead.textContent()) ?? "").replace(/[^\d]/g, ""));
  await dead.click();
  await expect.poll(() => matching(page)).toBe(orphans + deadCount);

  // Another filter narrows the list.
  await page.getByRole("group", { name: "Candidate enzymes" }).getByText(/^1–5 candidates/).click();
  await expect(page).toHaveURL(/cands=few/);
  await expect.poll(() => matching(page)).toBeLessThan(orphans);
  await expect(page.getByText(/^Candidates: /).first()).toBeVisible();

  // Ticking a hidden status shows more.
  const before = await matching(page);
  await status.getByText(/^Fixed in Human-GEM/).click();
  await expect(page).toHaveURL(/status=/);
  await expect.poll(() => matching(page)).toBeGreaterThanOrEqual(before);

  // The URL keeps the view.
  await page.reload();
  await expect(page.getByRole("group", { name: "Candidate enzymes" }).getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(status.getByRole("checkbox", { checked: true })).toHaveCount(4);

  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect.poll(() => matching(page)).toBe(all);
});

test("more filters, search and old links", async ({ page }) => {
  await page.goto("/gaps?where=m");
  // Ticked values under "More filters" keep the section open.
  const where = page.getByRole("group", { name: "Where in the cell" });
  await expect(where.getByRole("checkbox", { name: /Mitochondria/, checked: true })).toBeAttached();
  await expect(where).toBeVisible();

  await page.goto("/gaps?q=MAR0");
  expect(await matching(page)).toBeGreaterThan(0);
  await page.goto("/gaps?q=zzzz-no-such-gap");
  await expect(page.getByText("No gaps match these filters.")).toBeVisible();

  // ?good=1 and ?type= from older links still work.
  await page.goto("/gaps?good=1&type=orphan_reaction");
  await expect(page.getByRole("group", { name: "How easy" }).getByRole("checkbox", { name: /Good first gap/, checked: true })).toBeAttached();
  const res = await page.request.get("/api/gaps?type=orphan_reaction,dead_end_metabolite&where=c&pageSize=5");
  const body = (await res.json()) as { rows: { gap_type: string; compartments: string[] }[]; filters: unknown[] };
  expect(body.rows.length).toBeGreaterThan(0);
  expect(body.rows.every((r) => ["orphan_reaction", "dead_end_metabolite"].includes(r.gap_type) && r.compartments.includes("c"))).toBe(true);
  expect(body.filters.length).toBeGreaterThan(3);
});

test("the same reaction with the same gap in several compartments is listed once", async ({ page }) => {
  const res = await page.request.get("/api/gaps?type=orphan_reaction&pageSize=200&q=formyl-coa");
  const { rows } = (await res.json()) as { rows: { reaction_id: string; copies?: string[] }[] };
  const grouped = rows.find((r) => r.copies?.length);
  expect(grouped).toBeTruthy();
  for (const id of grouped!.copies!) expect(rows.map((r) => r.reaction_id)).not.toContain(id);
});

test("near-identical gaps are grouped into one row that opens to list them", async ({ page }) => {
  // Find the pathway the peptide hydrolysis reactions sit in; a search lists them one by one.
  const hit = await (await page.request.get("/api/gaps?type=orphan_reaction&pageSize=1&q=Hydrolysis of AlaGly")).json();
  const pathway = hit.rows[0].pathway_id as string;
  const grouped = await (await page.request.get(`/api/gaps?type=orphan_reaction&pageSize=200&pathway=${pathway}`)).json();
  type Row = { reaction_id: string; family?: { key: string; label: string; members: { reaction_id: string }[] } };
  const rows = grouped.rows as Row[];
  const peptides = rows.find((r) => r.family && /peptides/.test(r.family.label));
  expect(peptides).toBeTruthy();
  expect(peptides!.family!.members.length).toBeGreaterThan(100);
  const memberIds = new Set(peptides!.family!.members.map((m) => m.reaction_id));
  expect(rows.filter((r) => r !== peptides && memberIds.has(r.reaction_id))).toHaveLength(0);
  expect(grouped.gaps).toBeGreaterThan(grouped.total);

  const each = await (await page.request.get(`/api/gaps?type=orphan_reaction&pageSize=1&similar=each&pathway=${pathway}`)).json();
  expect(each.total).toBeGreaterThan(grouped.total);
  const one = await (await page.request.get(`/api/gaps?type=orphan_reaction&pageSize=1&family=${peptides!.family!.key}`)).json();
  expect(one.total).toBe(peptides!.family!.members.length);

  await page.goto(`/gaps?type=orphan_reaction&pathway=${pathway}`);
  await expect(page.getByTestId("families-note")).toBeVisible();
  const row = page.getByTestId("gap-family").filter({ hasText: /peptides/ });
  await row.getByText(/^Show all/).click();
  await expect(row.getByRole("listitem").first()).toBeVisible();
  await row.getByRole("link", { name: "Open group" }).click();
  await expect(page).toHaveURL(new RegExp(`family=${peptides!.family!.key}`));
  await expect(page.getByTestId("family-note")).toBeVisible();
});
