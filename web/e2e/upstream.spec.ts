import { expect, test } from "@playwright/test";
import { demoUser, randomOrphanReaction } from "./helpers";

test("an enzyme goes upstream only after a paper, two reviewers and a curator", async ({ browser }) => {
  const ada = await demoUser(browser, "Ada");
  const reactionId = await randomOrphanReaction(ada);
  const draft = (p: typeof ada) => p.getByRole("link", { name: "Draft a Human-GEM issue" });

  await ada.goto(`/reactions/${reactionId}`);
  await ada.getByPlaceholder("Gene symbol, e.g. HK1").fill("AKR1B1");
  await ada.getByRole("button", { name: /^AKR1B1 / }).click();
  await ada.getByPlaceholder(/PubMed ID, DOI, or link/).fill("25709564");
  await ada.getByRole("button", { name: "Submit for review" }).click();
  await expect(ada.getByRole("status")).toContainText("review queue");

  // A curator alone accepting it isn't enough for upstream: it needs a second reviewer.
  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto(`/reactions/${reactionId}`);
  await cora.getByRole("button", { name: "Curator actions" }).click();
  await cora.getByRole("button", { name: "Accept now" }).click();
  await expect(cora.getByText("accepted", { exact: true }).first()).toBeVisible();
  await cora.reload();
  await expect(draft(cora)).toHaveCount(0);
  await expect(cora.getByTestId("upstream-waiting")).toContainText("AKR1B1 still needs 1 more reviewer");

  // Accepted contributions can't be voted on, so make a second one with a second reviewer first.
  let reactionTwo = await randomOrphanReaction(ada);
  while (reactionTwo === reactionId) reactionTwo = await randomOrphanReaction(ada);
  await ada.goto(`/reactions/${reactionTwo}`);
  await ada.getByPlaceholder("Gene symbol, e.g. HK1").fill("AKR1B1");
  await ada.getByRole("button", { name: /^AKR1B1 / }).click();
  await ada.getByPlaceholder(/PubMed ID, DOI, or link/).fill("25709564");
  await ada.getByRole("button", { name: "Submit for review" }).click();
  await expect(ada.getByRole("status")).toContainText("review queue");

  const barbara = await demoUser(browser, "Barbara");
  await barbara.goto(`/reactions/${reactionTwo}`);
  await barbara.getByRole("button", { name: /Approve/ }).click();
  await expect(barbara.getByText("score 1 / 3 to accept")).toBeVisible();

  await cora.goto(`/reactions/${reactionTwo}`);
  await cora.getByRole("button", { name: "Curator actions" }).click();
  await cora.getByRole("button", { name: "Accept now" }).click();
  await expect(cora.getByText("accepted", { exact: true }).first()).toBeVisible();
  await cora.reload();
  const href = await draft(cora).getAttribute("href");
  const url = new URL(href!);
  expect(url.searchParams.get("title")).toContain(`Add AKR1B1 as the enzyme for \`${reactionTwo}\``);
  const body = url.searchParams.get("body")!;
  expect(body).toContain("PMID:25709564");
  expect(body).toMatch(/review by .*Barbara/);
  expect(body).toMatch(/review by .*Cora/);
});
