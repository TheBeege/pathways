import { expect, test } from "@playwright/test";
import { demoUser, randomOrphanReaction } from "./helpers";

test("contribute, review, curate, flag and revert", async ({ browser }) => {
  const ada = await demoUser(browser, "Ada");
  const reactionId = await randomOrphanReaction(ada);

  // Carl follows the reaction before anyone contributes.
  const carl = await demoUser(browser, "Carl");
  await carl.goto(`/reactions/${reactionId}`);
  await carl.getByRole("button", { name: "Follow" }).click();
  await expect(carl.getByRole("button", { name: "Following" })).toBeVisible();

  // Ada proposes an enzyme.
  await ada.goto(`/reactions/${reactionId}`);
  await ada.getByPlaceholder("Gene symbol, e.g. HK1").fill("AKR1B1");
  await ada.getByRole("button", { name: /^AKR1B1 / }).click();
  await ada.getByPlaceholder(/PubMed ID, DOI, or link/).fill("25709564");
  await ada.getByRole("button", { name: "Submit for review" }).click();
  await expect(ada.getByRole("status")).toContainText("review queue");

  // Carl is notified because he follows the reaction.
  await carl.goto("/notifications");
  await expect(carl.getByRole("link", { name: /New contribution on/ }).first()).toBeVisible();

  // Barbara approves; that counts 1 of the 3 needed, and Ada hears about it.
  const barbara = await demoUser(browser, "Barbara");
  await barbara.goto(`/reactions/${reactionId}`);
  await barbara.getByRole("button", { name: /Approve/ }).click();
  await expect(barbara.getByText("score 1 / 3 to accept")).toBeVisible();
  await ada.goto("/notifications");
  await expect(ada.getByRole("link", { name: /approved your contribution/ })).toBeVisible();

  // A curator accepts it directly, which closes the orphan gap.
  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto(`/reactions/${reactionId}`);
  await cora.getByRole("button", { name: "Curator actions" }).click();
  await cora.getByRole("button", { name: "Accept now" }).click();
  await expect(cora.getByText("accepted", { exact: true }).first()).toBeVisible();
  const gapsOf = async () => ((await (await cora.request.get(`/api/reactions/${reactionId}`)).json()).gaps as string[]);
  expect(await gapsOf()).not.toContain("orphan_reaction");

  // Dan disagrees and flags it.
  const dan = await demoUser(browser, "Dan");
  await dan.goto(`/reactions/${reactionId}`);
  await dan.getByRole("button", { name: "Flag a problem" }).click();
  await dan.getByLabel(/What's wrong/).fill("The cited paper studies the rat enzyme");
  await dan.getByRole("button", { name: "Send flag" }).click();
  await expect(dan.getByText("You flagged this")).toBeVisible();

  // The curator upholds the flag, which reverts the contribution and reopens the gap.
  await cora.goto("/review?tab=flags");
  await expect(cora.getByText("The cited paper studies the rat enzyme")).toBeVisible();
  await cora.getByRole("button", { name: "Uphold and remove" }).first().click();
  await expect(cora.getByText("No open flags.")).toBeVisible();
  await cora.goto(`/reactions/${reactionId}`);
  await expect(cora.getByText("reverted", { exact: true }).first()).toBeVisible();
  expect(await gapsOf()).toContain("orphan_reaction");

  await ada.goto("/notifications");
  await expect(ada.getByRole("link", { name: /reverted your contribution/ })).toBeVisible();
  await dan.goto("/notifications");
  await expect(dan.getByRole("link", { name: /agreed with your flag/ })).toBeVisible();

  await cora.goto("/review?tab=log");
  await expect(cora.getByText(/upheld a flag on/)).toBeVisible();
});
