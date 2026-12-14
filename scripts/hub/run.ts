// One press of a house's run button: starts one run of the house's own door,
// as `wake` in config/houses.ts names it, for a house on the street, unless a run is still going. Prints
// the outcome as one line of JSON. Run it with `npm run hub:run -- approval-desk`.

import { hubDatabasePath, hubFrozenAt } from "../../lib/hub";
import { liveStreet } from "../../lib/hub/street-file";
import { carryingLauncher, hubRunsFolder, startRun, type RunOutcome } from "./run-house";
import { chatsFolderOf } from "./talk-to-house";
import { crewPausedWords } from "./window-budget";

try {
  const outcome = startRun(
    {
      houses: liveStreet().houses,
      runsFolder: hubRunsFolder(),
      launch: carryingLauncher(),
      now: hubFrozenAt() ?? new Date(),
      resting: () => crewPausedWords(chatsFolderOf(hubDatabasePath()), hubFrozenAt() ?? new Date()),
    },
    process.argv.slice(2),
  );
  // Every outcome, refusals included, is an answer: the command itself worked.
  console.log(JSON.stringify(outcome));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  const outcome: RunOutcome = { outcome: "not_started", words: "The run couldn't be started. Nothing is running." };
  console.log(JSON.stringify(outcome));
  process.exitCode = 1;
}
