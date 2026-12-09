// What the village should show right now, as one line of JSON: the web hub's
// /api/village answer, plus `runs` when a house can be woken (step 24),
// which projects the widget's desk can answer (`canAnswer`, `canAnswerReal`,
// as the web desk gets them), so a project with no door shows no buttons,
// and, for the widget, the ledger under the village (step 44).
// Shared by village-state.ts and refresh.ts.

import { hubFrozenAt, type RunningRealFeeds } from "../../lib/demo";
import { villageNow } from "../../lib/hub";
import { houses } from "../../config/houses";
import { deskDoors } from "../../lib/decisions/desk-doors";
import { answerableProjects } from "../../lib/decisions/read";
import { readWhiteboards } from "../../app/api/clipboard/plans-on-disk";
import { readLedger } from "./ledger";
import { crewFilePath, crewProjectFolders } from "../../lib/feed/translators/build-board-crew";
import { plansFolderFrom } from "../../lib/village/clipboard";
import type { openHubStore } from "../../lib/store";
import { hubRunsFolder, runStatus } from "./run-house";

/**
 * `realFeeds`: which projects are real and which can't be read, from feeds that already have a fresh answer.
 * `withLedger`: the widget's refresh adds the ledger; the web hub's answer has none.
 */
export function villageAnswer(
  store: ReturnType<typeof openHubStore>,
  realFeeds: Pick<RunningRealFeeds, "projects" | "unreadable">,
  { withLedger = false } = {},
): string {
  const plans = { plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd(), houses };
  const now = villageNow({ store, now: hubFrozenAt() ?? new Date(), realFeeds });
  const village = {
    ...now,
    whiteboards: readWhiteboards(plans),
    ...(withLedger && {
      ledger: readLedger({
        ...plans,
        crewProjects: crewProjectFolders(crewFilePath()),
        otherProjects: now.withoutHouse?.map(({ project }) => project),
      }),
    }),
    ...answerableProjects(deskDoors(), realFeeds.projects),
  };
  const runs = runStatus(houses, hubRunsFolder());
  return JSON.stringify(runs.length === 0 ? village : { ...village, runs });
}
