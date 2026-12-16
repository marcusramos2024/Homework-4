import { defineConfig, devices } from "@playwright/test";

const isCI = !!process.env.CI;

export default defineConfig({
  testDir: "./tests/e2e",
  // Creates the Clerk test users and gets a testing token (tests/e2e/global.setup.ts).
  globalSetup: "./tests/e2e/global.setup.ts",
  // The flows share three Clerk test users, so run them one at a time.
  workers: 1,
  timeout: 60_000,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["html", { open: "never" }], ["github"]] : "list",
  use: {
    baseURL: "http://localhost:3000",
    // No traces: they would capture Clerk session cookies and the testing token, and CI
    // uploads the report as an artifact on failure.
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // CI builds first and tests the production server; locally use the dev server
    command: isCI ? "npm run start" : "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !isCI,
    timeout: 120_000,
  },
});
