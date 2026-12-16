import { expect, type Browser, type Page } from "@playwright/test";

/** Sign in a fresh demo user in its own browser context. */
export async function demoUser(browser: Browser, name: string, opts: { curator?: boolean } = {}): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/signin?next=/");
  await page.getByLabel("Demo sign-in: your display name").fill(`${name} ${Math.random().toString(36).slice(2, 6)}`);
  if (opts.curator) await page.getByLabel(/Try it as a curator/).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator('nav.hidden button:has-text("Sign out")')).toBeVisible();
  return page;
}

/** A random orphan reaction (enzyme unknown) that is part of a metabolic pathway. */
export async function randomOrphanReaction(page: Page): Promise<string> {
  const res = await page.request.get(`/api/gaps?type=orphan_reaction&similar=each&pageSize=200&page=${1 + Math.floor(Math.random() * 5)}`);
  const { rows } = (await res.json()) as { rows: { reaction_id: string }[] };
  return rows[Math.floor(Math.random() * rows.length)].reaction_id;
}
