import { expect, test } from "@playwright/test";
import { demoUser, randomOrphanReaction } from "./helpers";

test("a pathway credits people whose contributions were accepted", async ({ browser }) => {
  const ada = await demoUser(browser, "Ada");
  const reactionId = await randomOrphanReaction(ada);
  const reaction = await (await ada.request.get(`/api/reactions/${reactionId}`)).json();
  const pathwayId = (reaction.pathways as { id: string }[])[0].id;

  await ada.goto(`/reactions/${reactionId}`);
  await ada.getByPlaceholder("Gene symbol, e.g. HK1").fill("AKR1B1");
  await ada.getByRole("button", { name: /^AKR1B1 / }).click();
  await ada.getByPlaceholder(/PubMed ID, DOI, or link/).fill("25709564");
  await ada.getByRole("button", { name: "Submit for review" }).click();
  await expect(ada.getByRole("status")).toContainText("review queue");

  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto(`/reactions/${reactionId}`);
  await cora.getByRole("button", { name: "Curator actions" }).click();
  await cora.getByRole("button", { name: "Accept now" }).click();
  await expect(cora.getByText("accepted", { exact: true }).first()).toBeVisible();

  await cora.goto(`/pathways/${pathwayId}`);
  const credit = cora.locator("#credit");
  await expect(credit.getByRole("heading", { name: /People who improved this pathway/ })).toBeVisible();
  const link = credit.getByRole("link", { name: /^Ada [a-z0-9]{1,4}$/ });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", /\/contributors\//);
  await expect(cora.getByTestId("last-changed")).toContainText("Last changed");
});
