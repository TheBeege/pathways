import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

type Cy = { nodes: (s?: string) => { length: number } };
const reactionNodes = (page: import("@playwright/test").Page) =>
  page.evaluate(() => (window as unknown as { __pathwayMap: Cy }).__pathwayMap.nodes("[kind='reaction']").length);

test("glycolysis opens on its main route and can draw everything", async ({ page }) => {
  await page.goto("/pathways/glycolysis-gluconeogenesis");
  const detail = page.getByRole("group", { name: "How much to draw" });
  await expect(detail.getByRole("radio", { name: "Main route" })).toBeChecked();
  await expect(page.getByText(/Showing the main route: 10 of \d+ reactions/)).toBeVisible();
  await page.waitForFunction(() => !!(window as unknown as { __pathwayMap?: Cy }).__pathwayMap);
  await expect.poll(() => reactionNodes(page)).toBe(10);

  await detail.getByText("All reactions").click();
  await expect(detail.getByRole("radio", { name: "All reactions" })).toBeChecked();
  await expect.poll(() => reactionNodes(page)).toBeGreaterThan(30);
  await expect(page.getByText(/Showing the main route/)).toHaveCount(0);
});

test("a pathway without a main route has no main-route option", async ({ page }) => {
  await page.goto("/pathways/pyruvate-metabolism");
  const detail = page.getByRole("group", { name: "How much to draw" });
  await expect(detail.getByRole("radio", { name: "All reactions" })).toBeChecked();
  await expect(detail.getByRole("radio", { name: "Main route" })).toHaveCount(0);
});

test("someone writes a summary, a curator accepts it, and it shows with credit", async ({ browser }) => {
  const writer = await demoUser(browser, "Summary Writer");
  await writer.goto("/pathways/pyruvate-metabolism");
  await writer.getByRole("button", { name: "No summary yet. Write one?" }).click();
  const text =
    "Pyruvate is where sugar breakdown ends in the cytosol. From here the cell can burn it in mitochondria, " +
    "turn it into lactate when oxygen is short, or use it to build glucose and amino acids.";
  await writer.getByLabel("Summary of Pyruvate metabolism").fill(text);
  await writer.getByRole("button", { name: "Send for review" }).click();
  await expect(writer.getByText(/A curator will read your summary/)).toBeVisible();

  const curator = await demoUser(browser, "Summary Curator", { curator: true });
  await curator.goto("/review?tab=summaries");
  const item = curator.getByRole("listitem").filter({ hasText: "Summary of Pyruvate metabolism" }).filter({ hasText: "Summary Writer" }).first();
  await item.getByRole("button", { name: "Accept and publish" }).click();
  await expect(curator.getByText("No summaries waiting for review.")).toBeVisible();

  await writer.goto("/pathways/pyruvate-metabolism");
  const summary = writer.getByRole("region", { name: "Summary" });
  await expect(summary.getByText(/Pyruvate is where sugar breakdown ends/)).toBeVisible();
  await expect(summary.getByText(/Written by/)).toBeVisible();
  await expect(summary.getByRole("link", { name: /Summary Writer/ })).toBeVisible();
});

test("a curator edits the main route from the map", async ({ browser }) => {
  const curator = await demoUser(browser, "Route Curator", { curator: true });
  await curator.goto("/pathways/glycolysis-gluconeogenesis");
  await curator.waitForFunction(() => !!(window as unknown as { __pathwayMap?: Cy }).__pathwayMap);
  await expect.poll(() => reactionNodes(curator)).toBe(10);
  // Select pyruvate kinase on the map, then take it off the route.
  await curator.evaluate(() => {
    const cy = (window as unknown as { __pathwayMap: { getElementById: (id: string) => { emit: (e: string) => void } } }).__pathwayMap;
    cy.getElementById("r:MAR04358").emit("tap");
  });
  await curator.getByRole("button", { name: "Take off the main route" }).click();
  await expect(curator.getByText("Taken off the main route.")).toBeVisible();
  await expect.poll(() => reactionNodes(curator)).toBe(9);
  await curator.reload();
  await expect(curator.getByText(/Showing the main route: 9 of/)).toBeVisible();
});
