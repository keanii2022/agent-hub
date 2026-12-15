// What the village should show right now, as one line of JSON: the village
// state, plus `runs` when a house can be woken (step 24),
// which projects the widget's desk can answer (`canAnswer`), so a project
// with no door shows no buttons,
// and, for the widget, the ledger under the village (step 44) and the
// folders the "+" on the empty lot offers (step 49), and `closeLook` when the
// owner's hotkey asked for the close look (step 56).
// Shared by village-state.ts and refresh.ts.

import { catchUpHub, configuredRealFeeds, hubDatabasePath, hubFrozenAt, refreshRealFeeds, villageNow, type RunningRealFeeds } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { deskDoors } from "../../lib/decisions/desk-doors";
import { answerableProjects } from "../../lib/decisions/read";
import { readWhiteboards } from "../../lib/hub/plans-on-disk";
import { readLedger } from "./ledger";
import { foldersToMoveIn, foldersToSwapIn, liveStreet } from "../../lib/hub/street-file";
import { plansFolderFrom } from "../../lib/village/clipboard";
import { hubRunsFolder, runStatus } from "./run-house";
import { showRequestFileOf, takeShowRequest } from "../../lib/hub/show-request";
import { projectsWithApprovalWaiting } from "../../lib/feed/translators/chat-approvals";
import { chatsFolderOf } from "./talk-to-house";
import { crewWindowOf } from "./window-budget";
import { mailFolderOf, readMailboxes } from "../../lib/hub/mailboxes";

/**
 * `realFeeds`: which projects have feeds and which can't be read, from feeds that already have a fresh answer.
 * `withLedger`: the widget's refresh adds the ledger, and the folders its "+" offers; `hub:village-state` leaves both out.
 */
export function villageAnswer(
  store: ReturnType<typeof openHubStore>,
  realFeeds: Pick<RunningRealFeeds, "projects" | "unreadable">,
  { withLedger = false, closeLook = false } = {},
): string {
  const { street, houses, projectsFolders } = liveStreet();
  const plans = { plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd(), houses };
  const now = villageNow({ store, now: hubFrozenAt() ?? new Date(), realFeeds, houses });
  const village = {
    ...now,
    whiteboards: readWhiteboards(plans),
    mailboxes: readMailboxes(
      mailFolderOf(hubDatabasePath()),
      houses.flatMap((house) => ("forSale" in house ? [] : [house.project])),
      new Date(),
    ),
    ...(withLedger && { ledger: readLedger(plans), canMoveIn: foldersToMoveIn(street, projectsFolders), canSwapIn: Object.fromEntries(street.map((house) => [house.project, foldersToSwapIn(street, house.project, projectsFolders)])), crewWindow: crewWindowOf(chatsFolderOf(hubDatabasePath()), new Date(now.asOf)) }),
    ...answerableProjects(deskDoors(houses)),
    ...(closeLook && { closeLook: true }),
    approvalsWaiting: projectsWithApprovalWaiting(
      chatsFolderOf(hubDatabasePath()),
      now.projects.map((state) => state.project),
      new Date(now.asOf),
    ),
  };
  const runs = runStatus(houses, hubRunsFolder());
  return JSON.stringify(runs.length === 0 ? village : { ...village, runs });
}

/** One widget refresh: a catch-up, then the village with the widget's extras. Shared by refresh.ts and houses.ts. */
export async function widgetRefreshAnswer(): Promise<string> {
  const frozenAt = hubFrozenAt();
  const now = () => frozenAt ?? new Date();
  const feeds = configuredRealFeeds(process.env, { houses: liveStreet().houses, now });
  await refreshRealFeeds(feeds);
  const store = openHubStore(hubDatabasePath());
  try {
    const { realFeeds } = catchUpHub({ store, realFeeds: feeds });
    // A project's asks command takes a moment to run, so the catch-up's reading is the one the village goes by.
    const unreadable = realFeeds.filter((report) => report.problem !== null).map((report) => report.project);
    // Wall-clock time, even in a frozen hub: the request's age is how long ago the key was pressed.
    const closeLook = takeShowRequest(showRequestFileOf(hubDatabasePath()), new Date());
    return villageAnswer(store, { projects: feeds.map((feed) => feed.project), unreadable: () => unreadable }, { withLedger: true, closeLook });
  } finally {
    store.close();
  }
}
