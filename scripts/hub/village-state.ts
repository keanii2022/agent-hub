// Prints, as JSON, what the village should show right now: the very answer
// the web hub's /api/village gives. Only reads. Run it with
// `npm run hub:village-state`.
// When a house can be woken (step 24), the answer also carries `runs`: when
// each such house last ran and whether a run is going, for the widget's run
// buttons. It also says which projects the widget's desk can answer.
// Each project's asks command is run to the end first, so its state is fresh.

import { configuredRealFeeds, hubDatabasePath, refreshRealFeeds } from "../../lib/demo";
import { lookAtRealFeeds } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { villageAnswer } from "./village-answer";

async function villageState(): Promise<void> {
  const feeds = configuredRealFeeds();
  await refreshRealFeeds(feeds);
  const store = openHubStore(hubDatabasePath());
  try {
    console.log(villageAnswer(store, lookAtRealFeeds(feeds)));
  } finally {
    store.close();
  }
}

villageState().catch((problem: unknown) => {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
});
