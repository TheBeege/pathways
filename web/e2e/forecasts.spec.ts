import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

test("the forecast game is linked from predictions and says it is only a game", async ({ page }) => {
  await page.goto("/predictions");
  await page.getByRole("link", { name: "forecast game" }).click();
  await expect(page).toHaveURL(/\/forecasts$/);
  await expect(page.getByRole("heading", { name: "Forecast game" })).toBeVisible();
  await expect(page.getByText("Game points are not")).toBeVisible();
  await expect(page.locator("#rules")).toContainText("can't vote on, accept, reject or revert");
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
});

test("a signed-in player sees a full purse", async ({ browser }) => {
  const page = await demoUser(browser, "Forecaster");
  await page.goto("/forecasts");
  await expect(page.getByText("Game points free to stake")).toBeVisible();
  await expect(page.getByText("None yet.")).toBeVisible();
});
