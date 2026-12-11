// The owner's hotkey: shows the desktop and opens the widget's close look.
// Run it with `npm run hub:show`; README says how to bind it to a key.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { hubDatabasePath } from "../../lib/hub";
import { showRequestFileOf } from "../../lib/hub/show-request";
import { showHub } from "./show-hub";

const run = promisify(execFile);

showHub({ requestFile: showRequestFileOf(hubDatabasePath()), now: new Date(), run: ({ file, args }) => run(file, args).then(() => undefined) })
  .then((problems) => {
    for (const problem of problems) console.error(problem);
  })
  .catch((problem: unknown) => {
    console.error(problem instanceof Error ? problem.message : String(problem));
    process.exitCode = 1;
  });
