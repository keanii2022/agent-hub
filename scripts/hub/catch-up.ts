// One catch-up: reads every feed once, adds what is new to the record, and
// stops. Run it with
// `npm run hub:catch-up`.

import { catchUpHub, configuredRealFeeds, hubDatabasePath, hubFrozenAt, refreshRealFeeds } from "../../lib/hub";
import { feedTimeOf } from "../../lib/feed/format";
import { liveStreet } from "../../lib/hub/street-file";
import { openHubStore } from "../../lib/store";

const frozenAt = hubFrozenAt();
const now = () => frozenAt ?? new Date();
const feeds = configuredRealFeeds(process.env, { houses: liveStreet().houses, now });
// Each project's asks command is run to the end first, so this catch-up reads its fresh answer.
await refreshRealFeeds(feeds);
const store = openHubStore(hubDatabasePath());
try {
  const { realFeeds } = catchUpHub({ store, realFeeds: feeds });
  const added = realFeeds.reduce((sum, feed) => sum + feed.added, 0);
  const alreadyStored = realFeeds.reduce((sum, feed) => sum + feed.alreadyStored, 0);
  console.log(`Caught up to ${feedTimeOf(now())}: ${added} new lines, ${alreadyStored} already in the record.`);
  const refused = realFeeds.reduce((sum, feed) => sum + feed.refused.length, 0);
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
