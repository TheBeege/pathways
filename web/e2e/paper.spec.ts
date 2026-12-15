import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

test("start from a paper: suggested reactions, file statements, share with a co-author", async ({ browser }) => {
  const pmid = String(30_000_000 + Math.floor(Math.random() * 1_000_000));
  const ana = await demoUser(browser, "Ana");
  // The reaction page links here with the reaction pre-added.
  await ana.goto("/reactions/MAR04388");
  await ana.getByRole("link", { name: "Add evidence from a paper" }).first().click();
  await ana.getByLabel("PubMed ID or DOI").fill(pmid);
  await ana.getByRole("button", { name: "Find reactions" }).click();
  await expect(ana).toHaveURL(/add=MAR04388/);

  const item = ana.locator("li", { hasText: "MAR04388" }).first();
  await expect(item).toBeVisible();
  await item.getByLabel("It shows this reaction happens in humans").check();
  await item.getByLabel(/It shows LDHA is the enzyme/).check();
  await ana.getByLabel(/Note for reviewers/).fill("Figure 2, purified human enzyme");
  await ana.getByRole("button", { name: "File for review" }).click();
  await expect(ana.getByRole("status")).toContainText("Filed 2 statements for review");
  await expect(ana.getByText(/contribute\/paper\?ref=/)).toBeVisible();

  // The submissions show up on the reaction for review.
  await ana.goto("/reactions/MAR04388");
  await expect(ana.getByText(`PMID ${pmid}`).or(ana.getByText(pmid)).first()).toBeVisible();
});

test("paper page explains itself when signed out and rejects nonsense", async ({ page }) => {
  await page.goto("/contribute/paper?ref=not-a-paper");
  await expect(page.getByText("That isn't a PubMed ID, DOI or link we recognize.")).toBeVisible();
  await page.goto("/contribute/paper?ref=12345678&add=MAR04388");
  await expect(page.getByRole("link", { name: "Sign in to file what it shows" })).toBeVisible();
});
