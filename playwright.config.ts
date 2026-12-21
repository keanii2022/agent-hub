import { defineConfig, devices } from "@playwright/test";

// The widget tests serve the widget's files themselves (see e2e/widget-package.spec.ts),
// so no server is started.
export default defineConfig({
  testDir: "e2e",
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
