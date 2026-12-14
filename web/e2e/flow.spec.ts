import { expect, test } from "@playwright/test";

test("flow map shows which pathways feed which", async ({ page }) => {
  await page.goto("/map/flow");
  await page.waitForLoadState("networkidle");
  const map = page.getByTestId("flow-map");
  await expect(map).toBeVisible();
  await expect(page.getByText(/^\d+ pathways · \d+ links · \d+ crossings$/)).toBeVisible();
  expect(await map.locator("g[data-id]").count()).toBeGreaterThan(50);
  expect(await map.locator("path[marker-end]").count()).toBeGreaterThan(50);

  // Every link is drawn as an orthogonal route: only horizontal and vertical segments.
  const diagonal = await map.locator("path[marker-end]").evaluateAll((paths) =>
    paths.filter((p) => {
      const pts = (p.getAttribute("d") ?? "").match(/-?[\d.]+,-?[\d.]+/g)?.map((s) => s.split(",").map(Number)) ?? [];
      return pts.some((q, i) => i > 0 && Math.abs(q[0] - pts[i - 1][0]) > 0.5 && Math.abs(q[1] - pts[i - 1][1]) > 0.5);
    }).length,
  );
  expect(diagonal).toBe(0);

  // Find a pathway, then see what feeds it.
  await expect(async () => {
    await page.getByPlaceholder("Find a pathway…").fill("glycolysis");
    await page.getByRole("button", { name: "Glycolysis / Gluconeogenesis" }).click({ timeout: 1000 });
  }).toPass();
  await expect(page.getByRole("link", { name: "Open pathway" })).toBeVisible();
  await expect(page.getByText(/^(Fed by|Feeds)$/).first()).toBeVisible();

  await page.getByLabel("Layout").selectOption("neighborhood");
  await expect(page).toHaveURL(/layout=neighborhood/);
  await expect(page.getByText(/· \d+ crossings$/)).toBeVisible();
  await expect(map.locator("text").filter({ hasText: /^Around / }).first()).toBeAttached();

  // Boxes by molecule type: links between boxes are bundled, and there are few crossings.
  await page.getByLabel("Layout").selectOption("class");
  await expect(map.locator("text").filter({ hasText: /^Lipids & steroids$/ })).toBeAttached();
  await expect(map.locator('path[marker-end="url(#flow-bundle)"]').first()).toBeAttached();
  const crossings = Number((await page.getByText(/· \d+ crossings$/).textContent())?.match(/(\d+) crossings/)?.[1]);
  expect(crossings).toBeLessThan(30);
  await page.getByLabel("Layout").selectOption("neighborhood");

  await page.getByRole("link", { name: "More links" }).click();
  await expect(page).toHaveURL(/links=more.*layout=neighborhood/);
  await expect(page.getByRole("link", { name: "More links" })).toHaveAttribute("aria-current", "true");
});
