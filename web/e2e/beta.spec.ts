import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

test("a tester follows the guide, sends feedback without signing in, and an admin reads it", async ({ page, browser }) => {
  await page.goto("/beta");
  await expect(page.getByRole("heading", { name: "Thanks for testing Pathways" })).toBeVisible();
  await page.getByRole("link", { name: "Send feedback as a metabolic modeler" }).click();
  await expect(page).toHaveURL(/\/beta\/feedback\?track=modeler/);
  await expect(page.getByRole("radio", { name: /Metabolic modeler/ })).toBeChecked();

  const tag = Math.random().toString(36).slice(2, 8);
  const deadEnds = page.getByRole("group", { name: "Find dead ends in an area you know" });
  await deadEnds.getByRole("radio", { name: "Partly" }).check();
  await deadEnds.getByLabel("What happened? (optional)").fill(`Two dead ends are transport artifacts ${tag}`);
  await page.getByRole("group", { name: /under a minute/ }).getByRole("radio", { name: "Yes", exact: true }).check();
  await page.getByRole("group", { name: /How likely/ }).getByRole("radio", { name: "Likely", exact: true }).check();
  await page.getByLabel("What's the one thing we should fix first?").fill(`Search by disorder ${tag}`);
  await page.getByLabel("Email").fill("tester@example.org");
  await page.getByLabel(/20-minute call/).check();
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByRole("status")).toContainText("Your feedback was sent");

  // Signed-out visitors and ordinary members can't read responses.
  await page.goto("/beta/responses");
  await expect(page.getByText(/not found|could not be found/i).first()).toBeVisible();

  // Curators can't: responses hold testers' emails. Only admins.
  const curator = await demoUser(browser, "Cora", { curator: true });
  await curator.goto("/beta/responses");
  await expect(curator.getByText(/not found|could not be found/i).first()).toBeVisible();
  expect((await curator.request.get("/beta/responses/csv")).status()).toBe(404);

  const cora = await demoUser(browser, "Admin", { admin: true });
  await cora.goto("/beta/responses");
  const item = cora.locator("li", { hasText: `Search by disorder ${tag}` });
  await expect(item).toBeVisible();
  await expect(item).toContainText("Partly");
  await expect(item).toContainText("tester@example.org");
  await expect(item).toContainText("Wants a call");

  const csv = await cora.request.get("/beta/responses/csv");
  expect(csv.status()).toBe(200);
  const body = await csv.text();
  expect(body).toContain("task_dead-ends");
  expect(body).toContain(`Two dead ends are transport artifacts ${tag}`);
  expect((await page.request.get("/beta/responses/csv")).status()).toBe(404);
});

test("an empty form asks for at least one answer", async ({ page }) => {
  await page.goto("/beta/feedback?track=student");
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText("Please answer at least one question before sending.")).toBeVisible();
});
