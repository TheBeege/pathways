import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

// MAR04388 (lactate dehydrogenase) has no open gaps, so before reports existed there was no
// way to say anything was wrong with it.
const REACTION = "MAR04388";

test("report a problem on a reaction with no gaps, and a curator closes it", async ({ browser }) => {
  const eve = await demoUser(browser, "Eve");
  await eve.goto(`/reactions/${REACTION}`);
  await eve.getByRole("button", { name: "Report a problem" }).click();
  await eve.getByLabel("What's wrong?").selectOption({ label: "Wrong place in the cell" });
  const details = `Peroxisomal LDH activity is disputed (${Math.random().toString(36).slice(2, 8)})`;
  await eve.getByLabel("Details").fill(details);
  await eve.getByLabel(/Source/).fill("PMID 12042361");
  await eve.getByRole("button", { name: "Send report" }).click();
  await expect(eve.getByRole("status")).toContainText("a curator will look at it");
  await eve.reload();
  await expect(eve.getByText(details)).toBeVisible();

  // The curator sees it in the review queue and marks it fixed with a note.
  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto("/review?tab=reports");
  const item = cora.locator("li", { hasText: details });
  await expect(item).toBeVisible();
  await item.getByPlaceholder("Note to the reporter (optional)").fill("Moved to the cytosol");
  await item.getByRole("button", { name: "Mark fixed" }).click();
  await expect(item).toHaveCount(0); // it leaves the open queue

  // Eve hears back, and the page shows the outcome.
  await eve.goto("/notifications");
  await expect(eve.getByRole("link", { name: /fixed the problem you reported: Moved to the cytosol/ })).toBeVisible();
  await eve.goto(`/reactions/${REACTION}`);
  await expect(eve.getByText(/Fixed by .*Moved to the cytosol/)).toBeVisible();
});

test("signed-out visitors are asked to sign in to report", async ({ page }) => {
  await page.goto("/molecules/MAM02403");
  await page.getByRole("button", { name: "Report a problem" }).click();
  await expect(page.getByRole("link", { name: "Sign in to report a problem" })).toBeVisible();
});

test("missing citations don't count against completeness", async ({ page }) => {
  // Glycolysis has 43 reactions: one with no known enzyme, two with unmapped chemistry, and
  // many without a citation in the model. Only the first three count.
  await page.goto("/pathways/glycolysis-gluconeogenesis");
  await expect(page.getByText("93% complete").first()).toBeVisible();
});

test("the Report a problem link opens the form, and sign-in brings you back to it", async ({ page }) => {
  await page.goto("/reactions/MAR04388");
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: "Report a problem" }).click();
  await page.getByRole("link", { name: /Sign in to report/ }).click();
  await page.getByLabel("Demo sign-in: your display name").fill(`Rae ${Math.random().toString(36).slice(2, 6)}`);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/MAR04388#report$/);
  await expect(page.getByLabel("What's wrong?")).toBeVisible();
});
