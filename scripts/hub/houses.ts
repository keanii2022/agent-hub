// The widget's "+" and "move out": moves one house onto the street or off it,
// in the hub's own state file, and prints the outcome as one line of JSON.
// A move also carries the fresh village, as a refresh would print it, so the
// widget shows the new street at once.
//   npm run hub:houses -- move-in <project folder>
//   npm run hub:houses -- move-out <project>
//   npm run hub:houses -- swap <project> <project folder>
// Only the state file changes; the project's folder is never touched.

import { liveStreet, moveIn, moveOut, swapHouse, type Moving } from "../../lib/hub/street-file";
import { widgetRefreshAnswer } from "./village-answer";

const NOT_UNDERSTOOD: Moving = { moved: false, reason: "The street didn't understand what was asked, so nothing moved." };

function move([what, which, ...rest]: string[]): Moving {
  if (which === undefined || which.trim() === "") return NOT_UNDERSTOOD;
  const { file, projectsFolders } = liveStreet();
  if (what === "swap") return rest.length === 1 && rest[0].trim() !== "" ? swapHouse(file, which, rest[0], projectsFolders) : NOT_UNDERSTOOD;
  if (rest.length > 0) return NOT_UNDERSTOOD;
  if (what === "move-in") return moveIn(file, which, projectsFolders);
  if (what === "move-out") return moveOut(file, which, projectsFolders);
  return NOT_UNDERSTOOD;
}

async function moveAndAnswer(): Promise<void> {
  const moving = move(process.argv.slice(2));
  // Every outcome, refusals included, is an answer: the command itself worked.
  if (!moving.moved) {
    console.log(JSON.stringify(moving));
    return;
  }
  const village = await widgetRefreshAnswer().then(JSON.parse, (problem: unknown) => {
    // The house has moved all the same; the widget's next refresh shows it.
    console.error(problem instanceof Error ? problem.message : String(problem));
    return undefined;
  });
  console.log(JSON.stringify({ ...moving, village }));
}

moveAndAnswer().catch((problem: unknown) => {
  console.error(problem instanceof Error ? problem.message : String(problem));
  console.log(JSON.stringify({ moved: false, reason: "The street couldn't be changed, so nothing moved." } satisfies Moving));
  process.exitCode = 1;
});
