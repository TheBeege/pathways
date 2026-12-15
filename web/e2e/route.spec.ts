import { expect, test } from "@playwright/test";

test("glucose to lactate: the best route is glycolysis plus lactate dehydrogenase", async ({ page }) => {
  await page.goto("/route");
  await page.getByRole("combobox", { name: "From" }).fill("glucose");
  await page.getByRole("option", { name: /^glucose/ }).first().click();
  await page.getByRole("combobox", { name: "To" }).fill("L-lactate");
  await page.getByRole("option", { name: /^L-lactate/ }).first().click();
  await page.getByRole("button", { name: "Find routes" }).click();

  await expect(page).toHaveURL(/from=MAM01965&to=MAM02403/);
  const best = page.getByRole("article").first();
  await expect(best.getByRole("heading", { name: /Best route: 10 steps through Glycolysis/ })).toBeVisible();
  const steps = best.getByRole("list", { name: /Route 1, step by step/ });
  // Starts with hexokinase on glucose, passes the glycolysis intermediates, ends with LDH.
  await expect(steps.getByText("uses ATP, makes ADP").first()).toBeVisible();
  for (const name of ["glucose-6-phosphate", "fructose-1,6-bisphosphate", /^(PEP|phosphoenolpyruvate)$/, "pyruvate"]) {
    await expect(steps.getByRole("link", { name, exact: typeof name === "string" })).toBeVisible();
  }
  await expect(steps.getByText(/^LDHA, /)).toBeVisible();
  await expect(steps.getByText("uses NAD+ + Pi, makes NADH")).toBeVisible();
  // No shortcut through ATP or water.
  await expect(steps.getByRole("link", { name: "ATP", exact: true })).toHaveCount(0);
  // Alternatives (e.g. the methylglyoxal bypass) come after.
  const second = page.getByRole("article").nth(1);
  await second.getByText(/Show the \d+ steps/).click();
  await expect(second.getByRole("list", { name: /Route 2, step by step/ })).toBeVisible();
});

test("route API answers by name and explains impossible asks", async ({ request }) => {
  const res = await request.get("/api/route?from=phenylalanine&to=dopamine");
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  const names = body.routes[0].steps.map((s: { to: { name: string } }) => s.to.name);
  expect(names).toEqual(["tyrosine", "L-dopa", "dopamine"]);

  const hub = await (await request.get("/api/route?from=glucose&to=ATP")).json();
  expect(hub.routes).toHaveLength(0);
  expect(hub.problem).toMatch(/helper molecule/);

  expect((await request.get("/api/route?from=glucose")).status()).toBe(400);
});

test("molecule page links to the route finder", async ({ page }) => {
  await page.goto("/molecules/MAM01965");
  await page.getByRole("link", { name: "Find a route from here" }).click();
  await expect(page.getByRole("combobox", { name: "From" })).toHaveValue("glucose");
});
