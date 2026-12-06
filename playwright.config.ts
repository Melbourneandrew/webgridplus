import { defineConfig, devices } from "@playwright/test";

if (process.env.STAGING_TEST_URL && !/^https:\/\/webgridplus-staging\.[a-z0-9-]+\.workers\.dev$/.test(process.env.STAGING_TEST_URL)) {
  throw new Error("Remote smoke tests create synthetic data and require the staging Worker");
}

export default defineConfig({
  testDir: "tests/e2e",
  webServer: process.env.STAGING_TEST_URL ? undefined : {
    command: "npm run db:prepare && wrangler dev --local --ip 127.0.0.1 --port 3217 --var SESSION_SECRET:local-test-secret-never-use-in-production",
    url: "http://localhost:3217/login",
    reuseExistingServer: false,
    timeout: 120000,
  },
  use: {
    baseURL: process.env.STAGING_TEST_URL || "http://localhost:3217",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
