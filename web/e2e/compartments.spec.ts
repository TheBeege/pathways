import { expect, test } from "@playwright/test";

test("gene page labels where each reaction happens", async ({ page }) => {
  // LDHA: the lactate reaction appears once per compartment.
  await page.goto("/genes/ENSG00000134333");
  const row = (id: string) => page.locator("tbody tr", { has: page.getByText(id) });
  await expect(row("MAR04388").getByTestId("reaction-location")).toHaveText(/Cytosol/);
  await expect(row("MAR04281").getByTestId("reaction-location")).toHaveText(/Peroxisome/);
});

test("reaction page says where it happens and links the same reaction elsewhere", async ({ page }) => {
  await page.goto("/reactions/MAR04388");
  await expect(page.getByTestId("happens-in")).toHaveText(/Happens in\s*Cytosol/);
  await expect(page.getByRole("heading", { name: /Same reaction elsewhere in the cell/ })).toBeVisible();
  const list = page.getByTestId("same-elsewhere");
  await expect(list.getByRole("link", { name: /MAR04280.*Mitochondria/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /MAR04281.*Peroxisome/ })).toBeVisible();
});
