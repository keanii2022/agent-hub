// One widget refresh in one Node process: a catch-up (like hub:catch-up),
// then the village as one line of JSON (like hub:village-state). The widget
// runs this directly with node, not through npm, so a refresh starts Node once.
// A catch-up that fails prints nothing on stdout, like the old `a && b`.
// Each project's asks command is run to the end first, so the answer is fresh.

import { widgetRefreshAnswer } from "./village-answer";

async function refresh(): Promise<void> {
  console.log(await widgetRefreshAnswer());
}

refresh().catch((problem: unknown) => {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
});
