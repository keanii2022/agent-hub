// Prints, as JSON, what the village should show right now. Only reads. Run it with
// `npm run hub:village-state`.
// When a house can be woken (step 24), the answer also carries `runs`: when
// each such house last ran and whether a run is going, for the widget's run
// buttons. It also says which projects the widget's desk can answer.
// Each project's asks command is run to the end first, so its state is fresh.

import { configuredRealFeeds, hubDatabasePath, refreshRealFeeds } from "../../lib/hub";
import { lookAtRealFeeds } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { liveStreet } from "../../lib/hub/street-file";
import { villageAnswer } from "./village-answer";

async function villageState(): Promise<void> {
  const feeds = configuredRealFeeds(process.env, { houses: liveStreet().houses });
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
