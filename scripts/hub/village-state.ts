// Prints, as JSON, what the village should show right now: the very answer
// the web hub's /api/village gives. Only reads. Run it with
// `npm run hub:village-state`.

import { configuredRealFeeds, hubDatabasePath, hubFrozenAt } from "../../lib/demo";
import { lookAtRealFeeds, villageNow } from "../../lib/hub";
import { openHubStore } from "../../lib/store";

const store = openHubStore(hubDatabasePath());
try {
  const village = villageNow({
    store,
    now: hubFrozenAt() ?? new Date(),
    realFeeds: lookAtRealFeeds(configuredRealFeeds()),
  });
  console.log(JSON.stringify(village));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
} finally {
  store.close();
}
