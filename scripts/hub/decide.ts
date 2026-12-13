// Carries one answer from the desk, the way the web desk's button does, and
// prints the outcome as one line of JSON. Run it with
// `npm run hub:decide -- '{"project":"boxcutter","lineId":"7","choice":"approve"}'`.
// A reject needs its note: `..."choice":"reject","note":"Too late."}'`.

import { hubDatabasePath, hubFrozenAt } from "../../lib/hub";
import { deskDoors } from "../../lib/decisions/desk-doors";
import { liveStreet } from "../../lib/hub/street-file";
import type { DecisionOutcome } from "../../lib/decisions/words";
import { openHubStore, type HubStore } from "../../lib/store";
import { RECORD_UNREADABLE_WORDS, decideByCommand } from "./decide-by-command";

async function decide(): Promise<void> {
  let store: HubStore | null = null;
  try {
    store = openHubStore(hubDatabasePath());
    const outcome = await decideByCommand(
      {
        store,
        doors: deskDoors(liveStreet().houses),
        now: hubFrozenAt() ?? new Date(),
      },
      process.argv.slice(2),
    );
    // Every outcome, refusals included, is an answer: it is in the JSON, and the command itself worked.
    console.log(JSON.stringify(outcome));
  } catch (problem) {
    console.error(problem instanceof Error ? problem.message : String(problem));
    const outcome: DecisionOutcome = { outcome: "not_recorded", words: RECORD_UNREADABLE_WORDS };
    console.log(JSON.stringify(outcome));
    process.exitCode = 1;
  } finally {
    store?.close();
  }
}

void decide();
