import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);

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
  webServer: {
    // Runs the production build. Without DATABASE_URL it uses the bundled PGlite snapshot.
    command: `pnpm start --port ${PORT}`,
    // Lets e2e sign a demo user in as an admin (see E2E_ADMIN_NAME in e2e/helpers.ts). Only works off Vercel.
    env: { ADMIN_IDS: "demo-name:E2E Admin" },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
