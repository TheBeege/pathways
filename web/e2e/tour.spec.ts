import { expect, test } from "@playwright/test";

test("first-time visitors can take a five-step tour, and it doesn't come back once finished", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Take the tour" }).first().click();
  const card = page.getByRole("dialog", { name: "Welcome to Pathways" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading")).toBeFocused();
  for (const [title, url] of [
    ["The map", /\/map$/],
    ["A pathway", /\/pathways\/glycolysis-gluconeogenesis$/],
    ["The gap board", /\/gaps$/],
    ["Fill a gap", /\/guide$/],
  ] as const) {
    await page.getByRole("dialog").getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  }
  await page.getByRole("link", { name: "See good first gaps" }).click();
  await expect(page).toHaveURL(/good=1/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByText("New here?")).toHaveCount(0);
});

test("the tour can be dismissed, and pauses when you leave its page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Take the tour" }).first().click();
  await page.goto("/about");
  await expect(page.getByText(/Tour paused, step 1 of 5/)).toBeVisible();
  await page.getByRole("button", { name: "End tour" }).click();
  await expect(page.getByText(/Tour paused/)).toHaveCount(0);
});

test("text size control scales the page and is remembered", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Largest text" }).click();
  await expect(page.getByRole("button", { name: "Largest text" })).toHaveAttribute("aria-pressed", "true");
  const size = () => page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
  expect(await size()).toBe("20px");
  await page.goto("/map");
  expect(await size()).toBe("20px");
  await page.getByRole("button", { name: "Normal text size" }).click();
  expect(await size()).toBe("16px");
});
