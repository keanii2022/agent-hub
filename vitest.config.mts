import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Never the owner's own crew file: a test that wants crew runs writes its own.
    // Never the owner's projects folders either: a test that wants a pick list makes its own.
    env: { HUB_CREW_FILE: "", HUB_PROJECTS_FOLDERS: "" },
  },
});
