import { defineConfig, devices } from "@playwright/test";

import { FAKE_ORCID_PORT, ORCID_PORT, PORT } from "./e2e/ports";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      // Runs the production build. Without DATABASE_URL it uses the bundled PGlite snapshot;
      // with it (CI's postgres job), the real Postgres client.
      command: `pnpm start --port ${PORT}`,
      // Lets e2e sign a demo user in as an admin (see E2E_ADMIN_NAME in e2e/helpers.ts). Only works off Vercel.
      env: { ADMIN_IDS: "demo-name:E2E Admin" },
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `node e2e/fake-orcid.mjs`,
      url: `http://localhost:${FAKE_ORCID_PORT}`,
      env: { FAKE_ORCID_PORT: String(FAKE_ORCID_PORT) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // A second server with ORCID sign-in on, against the stand-in ORCID above (e2e/orcid.spec.ts).
      command: `pnpm start --port ${ORCID_PORT}`,
      url: `http://localhost:${ORCID_PORT}`,
      env: {
        ORCID_CLIENT_ID: "fake-client",
        ORCID_CLIENT_SECRET: "fake-secret",
        ORCID_BASE_URL: `http://localhost:${FAKE_ORCID_PORT}`,
        AUTH_SECRET: "e2e-orcid-secret",
        ADMIN_IDS: "0000-0001-5109-3700",
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
