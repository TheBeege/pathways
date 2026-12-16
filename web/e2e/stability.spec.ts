import { expect, test } from "@playwright/test";

test("a malformed review id shows the review page, not a server error", async ({ page }) => {
  for (const id of ["1.5", "99999999999999999999", "abc"]) {
    const res = await page.goto(`/review?id=${id}`);
    expect(res?.status(), `id=${id}`).toBeLessThan(500);
  }
});
