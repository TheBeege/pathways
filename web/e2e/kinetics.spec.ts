import { expect, test } from "@playwright/test";

// The demo snapshot has the schema but no UniProt kinetics (Sync data fills them on the live
// database), so this checks the pages and API cope either way.
test("reaction and gene pages carry enzyme speed data when there is some", async ({ page, request }) => {
  const res = await request.get("/api/reactions/MAR04388");
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(Array.isArray(body.kinetics)).toBeTruthy();

  await page.goto("/reactions/MAR04388");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const section = page.locator("#kinetics");
  if (body.kinetics.length) {
    await expect(section.getByRole("heading", { name: "How fast and what controls it" })).toBeVisible();
    await expect(section.getByText("CC BY 4.0").first()).toBeVisible();
  } else {
    await expect(section).toHaveCount(0);
  }

  await page.goto("/genes/LDHA");
  await expect(page.getByRole("heading", { level: 1, name: "LDHA" })).toBeVisible();
});
