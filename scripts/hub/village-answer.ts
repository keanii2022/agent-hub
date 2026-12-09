// What the village should show right now, as one line of JSON: the web hub's
// /api/village answer, plus `runs` when a house can be woken (step 24).
// Shared by village-state.ts and refresh.ts.

import { configuredRealFeeds, hubFrozenAt, type RunningRealFeeds } from "../../lib/demo";
import { lookAtRealFeeds, villageNow } from "../../lib/hub";
import { houses } from "../../config/houses";
import { readWhiteboards } from "../../app/api/clipboard/plans-on-disk";
import { plansFolderFrom } from "../../lib/village/clipboard";
import type { openHubStore } from "../../lib/store";
import { hubRunsFolder, runStatus } from "./run-house";

/** `realFeeds`: what a catch-up just found, so no project's records are read a second time. */
export function villageAnswer(
  store: ReturnType<typeof openHubStore>,
  realFeeds: Pick<RunningRealFeeds, "projects" | "unreadable"> = lookAtRealFeeds(configuredRealFeeds()),
): string {
  const village = {
    ...villageNow({ store, now: hubFrozenAt() ?? new Date(), realFeeds }),
    whiteboards: readWhiteboards({ plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd(), houses }),
  };
  const runs = runStatus(houses, hubRunsFolder());
  return JSON.stringify(runs.length === 0 ? village : { ...village, runs });
}
