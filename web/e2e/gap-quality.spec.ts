import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

// CMP-N-acetylneuraminate monooxygenase: other mammals have it (Cmah), humans don't (CMAHP is a
// pseudogene), and Human-GEM's development version has removed it.
const CMAH = "MAR04533";
// An orphan reaction whose EC number covers a whole enzyme family (phospholipases A2).
const FAMILY = "MAR09971";

test("a reaction humans can't run offers a Human-GEM issue only after a curator reviews it", async ({ browser, page }) => {
  await page.goto(`/reactions/${CMAH}`);
  await expect(page.getByText("Probably not a human reaction")).toBeVisible();
  await expect(page.getByText(/CMAHP is a pseudogene/)).toBeVisible();
  await expect(page.getByText("Removed in Human-GEM's development version")).toBeVisible();
  // An automated check alone doesn't go upstream.
  await expect(page.getByRole("link", { name: "Draft a Human-GEM issue" })).toHaveCount(0);
  await expect(page.getByTestId("upstream-waiting")).toContainText("needs a curator to review it");

  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto(`/reactions/${CMAH}`);
  await cora.getByText("Curator: mark as not a gap").click();
  await cora.getByLabel("Why it isn't a gap").selectOption("not_in_humans");
  await cora.getByLabel(/Explanation/).fill("Checked: CMAHP is a human pseudogene, so humans can't make Neu5Gc.");
  await cora.getByRole("button", { name: "Mark as not a gap" }).click();
  await expect(cora.getByText("Closed as not a gap")).toBeVisible();

  const href = await cora.getByRole("link", { name: "Draft a Human-GEM issue" }).getAttribute("href");
  const url = new URL(href!);
  expect(url.origin + url.pathname).toBe("https://github.com/SysBioChalmers/Human-GEM/issues/new");
  expect(url.searchParams.get("title")).toContain(CMAH);
  expect(url.searchParams.get("body")).toContain("### Proposed change");
  expect(url.searchParams.get("body")).toContain("Reviewed on Pathways");

  // Reopen it, so the demo data is as it was.
  await cora.getByRole("button", { name: "Reopen" }).click();
  await expect(cora.getByText("Closed as not a gap")).toHaveCount(0);
  await expect(cora.getByRole("link", { name: "Draft a Human-GEM issue" })).toHaveCount(0);
});

test("good first gaps leave out lost enzymes and name specific candidates", async ({ page }) => {
  const ids: string[] = [];
  for (let n = 1; n <= 10; n++) {
    const res = await page.request.get(`/api/gaps?type=orphan_reaction&good=1&pageSize=200&page=${n}`);
    const { rows } = (await res.json()) as { rows: { reaction_id: string }[] };
    ids.push(...rows.map((r) => r.reaction_id));
    if (rows.length < 200) break;
  }
  expect(ids.length).toBeGreaterThan(0);
  expect(ids).not.toContain(CMAH);
  await page.goto("/gaps?good=1");
  await expect(page.getByText(/^Candidates: /).first()).toBeVisible();
});

test("dead ends are grouped into clusters", async ({ page }) => {
  await page.goto("/gaps/checks");
  await expect(page.getByRole("heading", { name: "Model checks", level: 1 })).toBeVisible();
  await expect(page.getByText(/reactions stuck/).first()).toBeVisible();
  await page.getByText("Reactions in this cluster").first().click();
  await page.locator("details[open] a").first().click();
  await expect(page.getByText("Human-GEM's quality checks")).toBeVisible();
  await expect(page.getByText("Dead end.", { exact: true })).toBeVisible();
});

test("a curator marks a gap as not a gap, and reopens it", async ({ browser }) => {
  const cora = await demoUser(browser, "Cora", { curator: true });
  await cora.goto(`/reactions/${FAMILY}`);
  await expect(cora.getByText("Candidate human enzymes")).toBeVisible();
  await expect(cora.getByText(/covers a whole enzyme family/)).toBeVisible();
  await cora.getByText("Curator: mark as not a gap").click();
  await cora.getByLabel("Gap", { exact: true }).selectOption({ label: "No known enzyme" });
  await cora.getByLabel("Why it isn't a gap").selectOption("model_artifact");
  await cora.getByLabel(/Explanation/).fill("Lumped phospholipase step; the family is already in the model elsewhere.");
  await cora.getByRole("button", { name: "Mark as not a gap" }).click();
  // The page refreshes: the gap is closed, with the reason shown to everyone.
  await expect(cora.getByText("Closed as not a gap")).toBeVisible();
  await expect(cora.getByText("No open gaps")).toBeVisible();
  await expect(cora.getByText(/Lumped phospholipase step/)).toBeVisible();

  // Reopen it, so the demo data is as it was.
  await cora.getByRole("button", { name: "Reopen" }).click();
  await expect(cora.getByText("Closed as not a gap")).toHaveCount(0);
  await expect(cora.getByText("No open gaps")).toHaveCount(0);
});

test("model artifacts are left off the gap list, and say why", async ({ page }) => {
  // pitavastatin[c] <=> pitavastatin[r], filed under "Drug metabolism": a transport step.
  const res = await page.request.get("/api/gaps?type=orphan_reaction&pageSize=200&q=pitavastatin");
  const { rows } = (await res.json()) as { rows: { reaction_id: string }[] };
  expect(rows.map((r) => r.reaction_id)).not.toContain("MAR13021");
  await page.goto("/reactions/MAR13021");
  await expect(page.getByText(/Not on the gap list: transport steps/)).toBeVisible();
  await page.goto("/gaps/checks#left-out");
  await expect(page.getByRole("heading", { name: "Left off the gap list" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Lumped pseudo-reactions" })).toBeVisible();
  await page.goto("/gaps");
  await expect(page.getByRole("link", { name: "left off the list" })).toBeVisible();
});
