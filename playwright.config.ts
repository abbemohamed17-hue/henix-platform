import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against a running app on a LOCAL Supabase stack (see tests/e2e/README.md).
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.APP_URL ?? "http://localhost:3000", trace: "off" },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
});
