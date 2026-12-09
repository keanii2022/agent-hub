// One widget refresh in one Node process: a catch-up (like hub:catch-up),
// then the village as one line of JSON (like hub:village-state). The widget
// runs this directly with node, not through npm, so a refresh starts Node once.
// A catch-up that fails prints nothing on stdout, like the old `a && b`.

import { configuredRealFeeds, hubDatabasePath, hubFrozenAt } from "../../lib/demo";
import { catchUpHub } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { villageAnswer } from "./village-answer";

const frozenAt = hubFrozenAt();
const now = () => frozenAt ?? new Date();
const store = openHubStore(hubDatabasePath());
try {
  const feeds = configuredRealFeeds(process.env, { now });
  const { realFeeds } = catchUpHub({ store, now, realFeeds: feeds });
  // A project's asks command takes a moment to run, so the catch-up's reading is the one the village goes by.
  const unreadable = realFeeds.filter((report) => report.problem !== null).map((report) => report.project);
  console.log(villageAnswer(store, { projects: feeds.map((feed) => feed.project), unreadable: () => unreadable }, { withLedger: true }));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
} finally {
  store.close();
}
