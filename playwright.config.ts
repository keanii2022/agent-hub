import { defineConfig, devices } from "@playwright/test";

// The widget tests serve the widget's files themselves (see e2e/widget-package.spec.ts),
// so no server is started.
export default defineConfig({
  testDir: "e2e",
  // Playwright turns a required .mjs into CommonJS, where import.meta is a syntax error; Node loads these files as they are.
  build: { external: ["**/*.mjs"] },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
