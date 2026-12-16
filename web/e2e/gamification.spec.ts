import { expect, test, type Page } from "@playwright/test";
import { demoUser, randomOrphanReaction } from "./helpers";

async function myId(page: Page): Promise<string> {
  const href = await page.locator('nav.hidden a[href^="/contributors/"]').first().getAttribute("href");
  return decodeURIComponent(href!.replace("/contributors/", ""));
}

async function credit(page: Page, id: string) {
  return (await (await page.request.get(`/api/contributors/${encodeURIComponent(id)}/credit`)).json()) as {
    total_points: number;
    events: { activity: string; points: number }[];
  };
}

test("points come only from outcomes, and a revert takes them back", async ({ browser }) => {
  const ada = await demoUser(browser, "Ada");
  const adaId = await myId(ada);
  const reactionId = await randomOrphanReaction(ada);
  const reaction = await (await ada.request.get(`/api/reactions/${reactionId}`)).json();
  const pathwayId = (reaction.pathways as { id: string }[])[0].id;

  await ada.goto(`/reactions/${reactionId}`);
  await ada.getByPlaceholder("Gene symbol, e.g. HK1").fill("AKR1B1");
  await ada.getByRole("button", { name: /^AKR1B1 / }).click();
  await ada.getByPlaceholder(/PubMed ID, DOI, or link/).fill("25709564");
  await ada.getByRole("button", { name: "Submit for review" }).click();
  await expect(ada.getByRole("status")).toContainText("review queue");
  // Filing earns nothing.
  expect((await credit(ada, adaId)).total_points).toBe(0);

  // Bea approves; her review is pending, so it earns nothing yet.
  const bea = await demoUser(browser, "Bea");
  const beaId = await myId(bea);
  await bea.goto(`/reactions/${reactionId}`);
  await bea.getByRole("button", { name: /Approve/ }).click();
  await expect(bea.getByText("score 1 / 3 to accept")).toBeVisible();
  expect((await credit(bea, beaId)).total_points).toBe(0);

  // A curator accepts: Ada gets 20 for naming an orphan's enzyme, Bea 2 for a confirmed review.
  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto(`/reactions/${reactionId}`);
  await cora.getByRole("button", { name: "Curator actions" }).click();
  await cora.getByRole("button", { name: "Accept now" }).click();
  await expect(cora.getByText("accepted", { exact: true }).first()).toBeVisible();
  const adaCredit = await credit(ada, adaId);
  expect(adaCredit.total_points).toBe(20);
  expect(adaCredit.events.map((e) => e.activity)).toEqual(["enzyme_assigned"]);
  expect((await credit(bea, beaId)).total_points).toBe(2);

  // The leaderboard, this pathway's board and the contributor page all show it.
  await ada.goto("/leaderboard?period=30d");
  const adaLink = `a[href="/contributors/${encodeURIComponent(adaId)}"]`;
  const row = ada.getByRole("row").filter({ has: ada.locator(adaLink) });
  await expect(row).toContainText("20");
  await ada.goto(`/leaderboard?pathway=${encodeURIComponent(pathwayId)}`);
  await expect(ada.getByRole("row").filter({ has: ada.locator(adaLink) })).toContainText("20");

  // The contributor page's rank matches the all-time leaderboard.
  await ada.goto("/leaderboard");
  const hrefs = await ada.locator('tbody tr a[href^="/contributors/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  const position = hrefs.indexOf(`/contributors/${encodeURIComponent(adaId)}`) + 1;
  expect(position).toBeGreaterThan(0);

  await ada.goto(`/contributors/${encodeURIComponent(adaId)}`);
  await expect(ada.getByText("rank, all time").locator("..")).toContainText(`#${position}`);
  const milestones = ada.locator("#milestones");
  await expect(milestones.getByText("First contribution accepted")).toBeVisible();
  await expect(milestones.getByText("Enzyme finder")).toBeVisible();
  await expect(ada.locator("#points")).toContainText("Enzyme assigned to an orphan reaction");
  // Decided work shows the outcome, not vote buttons.
  await expect(ada.getByRole("button", { name: /Approve/ })).toHaveCount(0);
  await expect(ada.getByTestId("review-closed").first()).toContainText("Review closed");
  const csv = await (await ada.request.get(`/api/contributors/${encodeURIComponent(adaId)}/credit?format=csv`)).text();
  expect(csv.split("\n")[0]).toContain("agent_orcid");
  expect(csv).toContain("enzyme_assigned");

  // The pathway page counts the closed gap.
  await ada.goto(`/pathways/${pathwayId}`);
  await expect(ada.getByTestId("community-progress")).toContainText(/Contributors have closed \d+ gaps? here/);

  // Dan flags it and the curator upholds: Ada and Bea lose their points, Dan gains 5.
  const dan = await demoUser(browser, "Dan");
  const danId = await myId(dan);
  await dan.goto(`/reactions/${reactionId}`);
  await dan.getByRole("button", { name: "Flag a problem" }).click();
  await dan.getByLabel(/What's wrong/).fill("The cited paper studies the rat enzyme");
  await dan.getByRole("button", { name: "Send flag" }).click();
  await expect(dan.getByText("You flagged this")).toBeVisible();
  await cora.goto("/review?tab=flags");
  await cora.getByRole("button", { name: "Uphold and remove" }).first().click();
  await expect(cora.getByText("No open flags.")).toBeVisible();

  expect((await credit(ada, adaId)).total_points).toBe(0);
  expect((await credit(bea, beaId)).total_points).toBe(0);
  expect((await credit(dan, danId)).total_points).toBe(5);
});

test("the leaderboard explains how points work", async ({ page }) => {
  await page.goto("/leaderboard");
  await expect(page.getByRole("heading", { name: "How points work" })).toBeVisible();
  await expect(page.locator("#how")).toContainText("Enzyme assigned to an orphan reaction");
  await page.getByRole("link", { name: "Last 30 days" }).click();
  await expect(page).toHaveURL(/period=30d/);
  await expect(page.getByRole("link", { name: "Last 30 days" })).toHaveAttribute("aria-current", "page");
});
