import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGES = [
  "/",
  "/map",
  "/map/flow",
  "/pathways",
  "/pathways/glycolysis-gluconeogenesis",
  "/reactions/MAR04394",
  "/molecules/MAM01965",
  "/genes/ENSG00000159399",
  "/genes/ENSG00000134333",
  "/reactions/MAR04388",
  "/gaps",
  "/gaps?good=1",
  "/gaps/checks",
  "/reactions/MAR04533",
  "/overlay",
  "/route",
  "/route?from=glucose&to=L-lactate",
  "/landscape",
  "/landscape/lipid",
  "/landscape/brief",
  "/landscape/compare",
  "/review",
  "/leaderboard",
  "/guide",
  "/contribute/paper?ref=12345678&add=MAR04388",
  "/downloads",
  "/cite",
  "/about",
  "/data",
  "/review?tab=conflicts",
  "/signin",
  "/beta",
  "/beta/feedback",
];

for (const path of PAGES) {
  test(`no serious accessibility problems on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      // The map canvases are drawn by Cytoscape; their content is also in tables on the page.
      .exclude("canvas")
      .analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(
      serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(" ")}`),
    ).toEqual([]);
  });
}

test("no serious accessibility problems on signed-in curator pages", async ({ browser }) => {
  const { demoUser } = await import("./helpers");
  const page = await demoUser(browser, "Ally", { curator: true });
  for (const path of ["/review", "/review?tab=flags", "/review?tab=log", "/notifications", "/reactions/MAR04394", "/beta/responses"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude("canvas").analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${path} ${v.id}: ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
  }
});
