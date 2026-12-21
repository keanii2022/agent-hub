import { defineConfig, devices } from "@playwright/test";

// The widget tests serve the widget's files themselves (see e2e/widget-package.spec.ts),
// so no server is started.
export default defineConfig({
  testDir: "e2e",
  // Step 159: these test the old phone screens, which now redirect to the stage.
  // They go when the old screens' files are deleted.
  testIgnore: [
    "**/back-then-tap.spec.ts",
    "**/break-phone/alive.spec.ts",
    "**/break-phone/chat-polish.spec.ts",
    "**/break-phone/content.spec.ts",
    "**/break-phone/flows.spec.ts",
    "**/break-phone/hall.spec.ts",
    "**/break-phone/home.spec.ts",
    "**/break-phone/knock.spec.ts",
    "**/break-phone/layout.spec.ts",
    "**/break-phone/learning-proof.spec.ts",
    "**/break-phone/offline-shell.spec.ts",
    "**/break-phone/popup.spec.ts",
    "**/break-phone/redteam-61i.spec.ts",
    "**/break-phone/sound.spec.ts",
    "**/break-phone/street.spec.ts",
    "**/break/team-c.spec.ts",
    "**/calm-chat.spec.ts",
    "**/calm-look.spec.ts",
    "**/camera-feel.spec.ts",
    "**/house-card.spec.ts",
    "**/paste-pictures.spec.ts",
    "**/phone.spec.ts",
  ],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
