// One widget refresh in one Node process: a catch-up (like hub:catch-up),
// then the village as one line of JSON (like hub:village-state). The widget
// runs this directly with node, not through npm, so a refresh starts Node once.
// A catch-up that fails prints nothing on stdout, like the old `a && b`.

import { configuredRealFeeds, hubDatabasePath, hubFrozenAt } from "../../lib/demo";
import { catchUpHub } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { villageAnswer } from "./village-answer";

const frozenAt = hubFrozenAt();
const store = openHubStore(hubDatabasePath());
try {
  catchUpHub({ store, now: () => frozenAt ?? new Date(), realFeeds: configuredRealFeeds() });
  console.log(villageAnswer(store));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
} finally {
  store.close();
}
