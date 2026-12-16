/** ORCID sign-in, against the stand-in ORCID server. Runs on the second (ORCID-enabled) server. */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FAKE_ORCID_PORT, ORCID_PORT } from "./ports";

const base = `http://localhost:${ORCID_PORT}`;
test.use({ baseURL: base });

/** Choose what the stand-in ORCID answers on the next sign-in (see e2e/fake-orcid.mjs). */
async function orcidWill(context: BrowserContext, code: string) {
  await context.addCookies([{ name: "fake_orcid", value: code, url: `http://localhost:${FAKE_ORCID_PORT}` }]);
}

const signedIn = (page: Page) => page.locator('nav.hidden button:has-text("Sign out")');
const profileLink = (page: Page, id: string) => page.locator(`nav.hidden a[href="/contributors/${id}"]`);

test("a researcher signs in with ORCID and lands where they started", async ({ page }) => {
  await page.goto("/signin?next=/leaderboard");
  // Real sign-in is on, so the demo form is gone.
  await expect(page.getByLabel("Demo sign-in: your display name")).toHaveCount(0);
  await page.getByRole("link", { name: /ORCID/ }).first().click();
  await expect(page).toHaveURL(`${base}/leaderboard`);
  await expect(signedIn(page)).toBeVisible();
  await expect(profileLink(page, "0000-0002-1825-0097")).toHaveText("Rosalind Testfield");
  // The one-time state cookie is cleared.
  expect((await page.context().cookies(base)).map((c) => c.name)).not.toContain("orcid_state");
});

test("a researcher with no public name is shown by their iD", async ({ page, context }) => {
  await orcidWill(context, "noname");
  await page.goto("/auth/orcid?next=/");
  await expect(signedIn(page)).toBeVisible();
  await expect(profileLink(page, "0000-0002-9079-593X")).toHaveText("0000-0002-9079-593X");
});

test("an off-site next link is ignored", async ({ page }) => {
  await page.goto("/auth/orcid?next=//evil.example.com/");
  await expect(page).toHaveURL(`${base}/`);
});

for (const [code, message] of [
  ["rejected", "ORCID didn't accept the sign-in. Please try again."],
  ["down", "ORCID isn't responding right now. Please try again in a few minutes."],
  ["garbage", "We couldn't reach ORCID. Please try again in a few minutes."],
  ["drop", "We couldn't reach ORCID. Please try again in a few minutes."],
  ["noid", "ORCID didn't return an iD. Please try again."],
] as const) {
  test(`ORCID answering "${code}" sends you back to sign in with a message`, async ({ page, context }) => {
    await orcidWill(context, code);
    await page.goto("/auth/orcid?next=/leaderboard");
    await expect(page).toHaveURL(/\/signin\?error=/);
    await expect(page.getByText(message)).toBeVisible();
    await expect(signedIn(page)).toHaveCount(0);
  });
}

test("pressing Deny on ORCID comes back as a cancelled sign-in", async ({ page }) => {
  await page.goto("/auth/orcid/callback?error=access_denied&error_description=User+denied+access");
  await expect(page.getByText("Sign-in with ORCID was cancelled.")).toBeVisible();
  await expect(signedIn(page)).toHaveCount(0);
});

test("a callback without the matching state is refused", async ({ page }) => {
  await page.goto("/auth/orcid/callback?code=member&state=forged");
  await expect(page).toHaveURL(/\/signin\?error=/);
  await expect(page.getByText("Sign-in expired. Please try again.")).toBeVisible();
  await expect(signedIn(page)).toHaveCount(0);
});

test("with ORCID on, beta responses are for admins only", async ({ page, browser }) => {
  // A signed-in researcher who isn't an admin gets a 404.
  await page.goto("/auth/orcid?next=/");
  await expect(signedIn(page)).toBeVisible();
  expect((await page.goto("/beta/responses"))?.status()).toBe(404);
  expect((await page.request.get("/beta/responses/csv")).status()).toBe(404);

  // The iD in ADMIN_IDS can read them.
  const ctx = await browser.newContext({ baseURL: base });
  await orcidWill(ctx, "admin");
  const admin = await ctx.newPage();
  await admin.goto("/auth/orcid?next=/");
  await expect(signedIn(admin)).toBeVisible();
  expect((await admin.goto("/beta/responses"))?.status()).toBe(200);
  expect((await admin.request.get("/beta/responses/csv")).status()).toBe(200);
  await ctx.close();
});
