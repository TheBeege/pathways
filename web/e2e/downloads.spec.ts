import { expect, test } from "@playwright/test";

test("downloads say which data version they are and can be checked against release.json", async ({ page, request }) => {
  await page.goto("/downloads");
  await expect(page.locator("p", { hasText: "Current data version:" })).toContainText(/Human-GEM \d[\d.]* \+ \d+ community contribution/);
  await expect(page.getByRole("link", { name: "dated release" })).toHaveAttribute("href", /github\.com\/TheBeege\/pathways\/releases/);

  const genes = await request.get("/api/export/genes.tsv");
  expect(genes.headers()["content-disposition"]).toMatch(/pathways-\d{4}-\d{2}-\d{2}-genes\.tsv/);
  expect(genes.headers()["x-pathways-data-version"]).toMatch(/^Human-GEM /);

  const release = await (await request.get("/api/export/release.json")).json();
  expect(release.version.label).toMatch(/^Human-GEM /);
  expect(release.citation).toContain(release.version.label);
  const body = await genes.body();
  const { createHash } = await import("node:crypto");
  expect(createHash("sha256").update(body).digest("hex")).toBe(release.files["pathways-genes.tsv"].sha256);
});
