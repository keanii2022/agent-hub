import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Never the owner's own crew file: a test that wants crew runs writes its own.
    env: { HUB_CREW_FILE: "" },
  },
});
