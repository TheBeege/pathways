import { expect, test } from "@playwright/test";
import { demoUser, randomOrphanReaction } from "./helpers";

test("a contribution for a reaction that doesn't exist gets a message, not an error page", async ({ browser }) => {
  const ada = await demoUser(browser, "Ada");
  const reactionId = await randomOrphanReaction(ada);
  await ada.goto(`/reactions/${reactionId}`);
  await ada.getByPlaceholder("Gene symbol, e.g. HK1").fill("AKR1B1");
  await ada.getByRole("button", { name: /^AKR1B1 / }).click();
  await ada.getByPlaceholder(/PubMed ID, DOI, or link/).fill("25709564");
  // A stale or tampered form.
  const form = ada.locator("form", { has: ada.getByRole("button", { name: "Submit for review" }) });
  await form.locator('input[type=hidden][name="reactionId"]').evaluate((el) => {
    (el as HTMLInputElement).value = "MAR_DOES_NOT_EXIST";
  });
  await form.getByRole("button", { name: "Submit for review" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "That reaction could not be found" })).toBeVisible();
});

test("anonymous share links are limited per network address", async ({ browser }) => {
  // A made-up address, so reruns against a long-lived local server don't collide.
  const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ip } });
  const page = await ctx.newPage();
  const share = async () => {
    await page.goto("/overlay");
    await page.getByLabel("Genes or metabolites").fill("HK2\t2.1\nPKM\t2.4");
    await page.getByRole("button", { name: "Map my data" }).click();
    await page.getByRole("button", { name: "Create a share link" }).click();
  };
  for (let i = 0; i < 5; i++) {
    await share();
    await expect(page.getByLabel("Share link")).toHaveValue(/\/overlay\?share=/);
  }
  await share();
  await expect(page.getByText(/This network has made 5 share links today/)).toBeVisible();
  await ctx.close();
});
