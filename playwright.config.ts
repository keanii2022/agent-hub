import { defineConfig, devices } from "@playwright/test";
import {
  DECISIONS_HUB_BUILD_FOLDER,
  DECISIONS_HUB_MOMENT,
  DECISION_TESTS,
  DEFAULT_HUB_PORT,
  decisionsHubPort,
  decisionsHubRecord,
  decisionsHubUrl,
} from "./e2e/decisions-hub";
import { CREW_FILE_VARIABLE } from "./config/houses";
import { FROZEN_HUB_MOMENT, frozenHubRecord } from "./e2e/frozen-hub";
import { HUB_DATABASE_PATH_VARIABLE, HUB_FROZEN_AT_VARIABLE } from "./lib/hub/running";
import { HUB_PLANS_FOLDER_VARIABLE } from "./lib/village/clipboard";
import { SCRIPTED_PLANS_FOLDER } from "./e2e/scripted-plans";

// HUB_PORT lets two checkouts run their browser tests at the same time.
const port = process.env.HUB_PORT ?? DEFAULT_HUB_PORT;
const hubUrl = `http://localhost:${port}`;

/** Starts a test hub's record afresh with the invented test village, and nothing else. */
const seedTheRecord = (databasePath: string) =>
  `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --import ./scripts/hub/find-typescript.ts e2e/fixture-village.ts ${databasePath}`;

export default defineConfig({
  testDir: "e2e",
  use: { baseURL: hubUrl },
  projects: [
    { name: "chromium", testIgnore: DECISION_TESTS, use: { ...devices["Desktop Chrome"] } },
    // See e2e/decisions-hub.ts: the tests that decide have a hub to themselves.
    {
      name: "decisions",
      testMatch: DECISION_TESTS,
      use: { ...devices["Desktop Chrome"], baseURL: decisionsHubUrl() },
    },
  ],
  webServer: [
    {
      command: `${seedTheRecord(frozenHubRecord(port))} && npm run hub -- -p ${port}`,
      url: hubUrl,
      reuseExistingServer: true,
      // The tests' own hub stays on one moment and reads only the invented test
      // village, written afresh into its own record before it starts.
      env: {
        [HUB_FROZEN_AT_VARIABLE]: FROZEN_HUB_MOMENT,
        [HUB_DATABASE_PATH_VARIABLE]: frozenHubRecord(port),
        // The clipboard reads invented plans kept in this repo, never the owner's own projects.
        [HUB_PLANS_FOLDER_VARIABLE]: SCRIPTED_PLANS_FOLDER,
        // Nor the owner's own crew file: no real crew run ever lands in a screenshot.
        [CREW_FILE_VARIABLE]: "",
      },
    },
    {
      command: `${seedTheRecord(decisionsHubRecord())} && npm run hub -- -p ${decisionsHubPort()}`,
      url: decisionsHubUrl(),
      // Never a hub left over from before: its record would already hold the last run's decisions.
      reuseExistingServer: false,
      env: {
        [HUB_FROZEN_AT_VARIABLE]: DECISIONS_HUB_MOMENT,
        [HUB_DATABASE_PATH_VARIABLE]: decisionsHubRecord(),
        HUB_BUILD_FOLDER: DECISIONS_HUB_BUILD_FOLDER,
        [HUB_PLANS_FOLDER_VARIABLE]: SCRIPTED_PLANS_FOLDER,
        [CREW_FILE_VARIABLE]: "",
      },
    },
  ],
});
