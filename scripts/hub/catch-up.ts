// One catch-up: adds what the running hub would have added by now (the
// scripted days, the real feeds read again) and stops. Run it with
// `npm run hub:catch-up`.

import { configuredRealFeeds, hubDatabasePath, hubFrozenAt, refreshRealFeeds } from "../../lib/demo";
import { catchUpHub } from "../../lib/hub";
import { openHubStore } from "../../lib/store";

const frozenAt = hubFrozenAt();
const now = () => frozenAt ?? new Date();
const feeds = configuredRealFeeds(process.env, { now });
// Each project's asks command is run to the end first, so this catch-up reads its fresh answer.
await refreshRealFeeds(feeds);
const store = openHubStore(hubDatabasePath());
try {
  const { play, realFeeds } = catchUpHub({ store, now, realFeeds: feeds });
  const added = play.added + realFeeds.reduce((sum, feed) => sum + feed.added, 0);
  const alreadyStored = play.alreadyStored + realFeeds.reduce((sum, feed) => sum + feed.alreadyStored, 0);
  console.log(`Caught up to ${play.upTo}: ${added} new lines, ${alreadyStored} already in the record.`);
  for (const script of play.brokenScripts) {
    console.error(`${script.project}'s scripted day couldn't be played: ${script.reason}`);
  }
  const refused = play.refused.length + realFeeds.reduce((sum, feed) => sum + feed.refused.length, 0);
  if (refused > 0) console.error(`${refused} lines were refused and not stored.`);
  for (const feed of realFeeds) {
    if (feed.problem !== null) console.error(`${feed.project}'s own records couldn't be read.`);
  }
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
} finally {
  store.close();
}
