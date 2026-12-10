// What the village should show right now, as one line of JSON: the web hub's
// /api/village answer, plus `runs` when a house can be woken (step 24),
// which projects the widget's desk can answer (`canAnswer`, as the web desk
// gets it), so a project with no door shows no buttons,
// and, for the widget, the ledger under the village (step 44) and the
// folders the "+" on the empty lot offers (step 49).
// Shared by village-state.ts and refresh.ts.

import { catchUpHub, configuredRealFeeds, hubDatabasePath, hubFrozenAt, refreshRealFeeds, villageNow, type RunningRealFeeds } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { deskDoors } from "../../lib/decisions/desk-doors";
import { answerableProjects } from "../../lib/decisions/read";
import { readWhiteboards } from "../../app/api/clipboard/plans-on-disk";
import { readLedger } from "./ledger";
import { foldersToMoveIn, liveStreet } from "../../lib/hub/street-file";
import { plansFolderFrom } from "../../lib/village/clipboard";
import { hubRunsFolder, runStatus } from "./run-house";

/**
 * `realFeeds`: which projects have feeds and which can't be read, from feeds that already have a fresh answer.
 * `withLedger`: the widget's refresh adds the ledger, and the folders its "+" offers; the web hub's answer has neither.
 */
export function villageAnswer(
  store: ReturnType<typeof openHubStore>,
  realFeeds: Pick<RunningRealFeeds, "projects" | "unreadable">,
  { withLedger = false } = {},
): string {
  const { street, houses, projectsFolders } = liveStreet();
  const plans = { plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd(), houses };
  const now = villageNow({ store, now: hubFrozenAt() ?? new Date(), realFeeds, houses });
  const village = {
    ...now,
    whiteboards: readWhiteboards(plans),
    ...(withLedger && { ledger: readLedger(plans), canMoveIn: foldersToMoveIn(street, projectsFolders) }),
    ...answerableProjects(deskDoors()),
  };
  const runs = runStatus(houses, hubRunsFolder());
  return JSON.stringify(runs.length === 0 ? village : { ...village, runs });
}

/** One widget refresh: a catch-up, then the village with the widget's extras. Shared by refresh.ts and houses.ts. */
export async function widgetRefreshAnswer(): Promise<string> {
  const frozenAt = hubFrozenAt();
  const now = () => frozenAt ?? new Date();
  const feeds = configuredRealFeeds(process.env, { now });
  await refreshRealFeeds(feeds);
  const store = openHubStore(hubDatabasePath());
  try {
    const { realFeeds } = catchUpHub({ store, realFeeds: feeds });
    // A project's asks command takes a moment to run, so the catch-up's reading is the one the village goes by.
    const unreadable = realFeeds.filter((report) => report.problem !== null).map((report) => report.project);
    return villageAnswer(store, { projects: feeds.map((feed) => feed.project), unreadable: () => unreadable }, { withLedger: true });
  } finally {
    store.close();
  }
}
