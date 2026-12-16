/** What signed-in people who aren't curators or admins can't do. Server-side checks are in test/curation.test.ts. */
import { expect, test } from "@playwright/test";
import { demoUser } from "./helpers";

test("a signed-in member can't open beta responses or their CSV", async ({ browser }) => {
  const member = await demoUser(browser, "Mira");
  expect((await member.goto("/beta/responses"))?.status()).toBe(404);
  await expect(member.getByText(/not found|could not be found/i).first()).toBeVisible();
  expect((await member.request.get("/beta/responses/csv")).status()).toBe(404);
  await member.context().close();
});

test("members don't get the curator tabs or controls on the review queue", async ({ browser }) => {
  const member = await demoUser(browser, "Milo");
  await member.goto("/review");
  await expect(member.getByRole("link", { name: "Problem reports" })).toBeVisible();
  await expect(member.getByRole("link", { name: "Flags", exact: true })).toHaveCount(0);
  await expect(member.getByRole("link", { name: "Moderation log" })).toHaveCount(0);
  await expect(member.getByRole("button", { name: "Curator actions" })).toHaveCount(0);
  // Asking for the flags tab by URL doesn't show it either.
  await member.goto("/review?tab=flags");
  await expect(member.getByText("You're a curator")).toHaveCount(0);
  await member.context().close();

  const curator = await demoUser(browser, "Cleo", { curator: true });
  await curator.goto("/review");
  await expect(curator.getByRole("link", { name: "Flags", exact: true })).toBeVisible();
  await curator.context().close();
});
