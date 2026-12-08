// Prints, as JSON, what the village should show right now: the very answer
// the web hub's /api/village gives. Only reads. Run it with
// `npm run hub:village-state`.
// When a house can be woken (step 24), the answer also carries `runs`: when
// each such house last ran and whether a run is going, for the widget's run
// buttons. With no such house it is exactly the web hub's answer.

import { configuredRealFeeds, hubDatabasePath, hubFrozenAt } from "../../lib/demo";
import { lookAtRealFeeds, villageNow } from "../../lib/hub";
import { houses } from "../../config/houses";
import { openHubStore } from "../../lib/store";
import { hubRunsFolder, runStatus } from "./run-house";

const store = openHubStore(hubDatabasePath());
try {
  const village = villageNow({
    store,
    now: hubFrozenAt() ?? new Date(),
    realFeeds: lookAtRealFeeds(configuredRealFeeds()),
  });
  const runs = runStatus(houses, hubRunsFolder());
  console.log(JSON.stringify(runs.length === 0 ? village : { ...village, runs }));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
} finally {
  store.close();
}
