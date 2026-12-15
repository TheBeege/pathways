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
    await page.getByRole("option", { name: "Glycolysis / Gluconeogenesis" }).click({ timeout: 1000 });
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

test("a plain wheel scrolls the page past the flow map; Ctrl + wheel zooms it", async ({ page }) => {
  await page.goto("/map/flow");
  await page.waitForLoadState("networkidle");
  const map = page.getByTestId("flow-map");
  const box = (await map.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 80);
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
  await expect(page.getByText(/scroll to zoom the map/)).toBeVisible();

  const view = await map.getAttribute("viewBox");
  const b2 = (await map.boundingBox())!;
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  await expect.poll(() => map.getAttribute("viewBox")).not.toBe(view);
});

test("find a pathway from the keyboard, and pathway pages list what feeds them", async ({ page }) => {
  await page.goto("/map/flow");
  await page.waitForLoadState("networkidle");
  const find = page.getByRole("combobox", { name: "Find a pathway" });
  await expect(async () => {
    await find.fill("");
    await find.pressSequentially("pyruvate");
    await expect(page.getByRole("option").first()).toBeVisible({ timeout: 1000 });
  }).toPass();
  await find.press("ArrowDown");
  await find.press("ArrowUp");
  await find.press("Enter");
  await expect(page.getByRole("region", { name: /Links for Pyruvate metabolism/ })).toBeVisible();
  await expect(page.getByText(/Pyruvate metabolism selected\. Fed by \d+ and feeds \d+ pathways/)).toBeAttached();

  await page.goto("/pathways/glycolysis-gluconeogenesis");
  const connects = page.locator("#connections");
  await expect(connects.getByRole("heading", { name: "How it connects" })).toBeVisible();
  await expect(connects.getByRole("heading", { name: /^(Fed by|Feeds)$/ }).first()).toBeVisible();
  await expect(connects.getByRole("link").nth(1)).toHaveAttribute("href", /^\/(pathways\/|map\/flow)/);
});
