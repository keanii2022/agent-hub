// Prints, as JSON, what the village should show right now: the very answer
// the web hub's /api/village gives. Only reads. Run it with
// `npm run hub:village-state`.
// When a house can be woken (step 24), the answer also carries `runs`: when
// each such house last ran and whether a run is going, for the widget's run
// buttons. With no such house it is exactly the web hub's answer.

import { hubDatabasePath } from "../../lib/demo";
import { openHubStore } from "../../lib/store";
import { villageAnswer } from "./village-answer";

const store = openHubStore(hubDatabasePath());
try {
  console.log(villageAnswer(store));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
} finally {
  store.close();
}
