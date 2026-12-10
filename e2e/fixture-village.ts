// The browser tests' village. Every line here is invented and only ever written
// into a test hub's own record before it starts (H10): the app itself never
// makes up activity.

import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { openHubStore } from "../lib/store";

/** The one occupied house in the list, and its three invented agents. */
export const FIXTURE_HOUSE = "boxcutter";
export const FIXTURE_AGENTS = ["builder", "checker", "planner"] as const;

const approveOrReject = [
  { id: "approve", label: "Approve" },
  { id: "reject", label: "Reject" },
];

function line(minute: string, fields: Record<string, unknown>) {
  return {
    project: FIXTURE_HOUSE,
    step: "work",
    status: "working",
    when: `2026-10-05T14:${minute}Z`,
    demo: false,
    ...fields,
  };
}

/**
 * At the frozen moment (14:07:30) all three agents are in: the builder and the
 * planner are working, and the checker waits on two asks, one of them urgent.
 * A letter the planner wrote waits on the desk to be read.
 */
export const FIXTURE_LINES = [
  line("01:00", { agent: "planner", request: "PLAN-1", what: "Laid out the week's boxes", id: "fixture-line-1" }),
  line("02:00", {
    agent: "checker",
    request: "POSTER-1",
    step: "gate",
    what: "Send the new poster to the printer?",
    status: "needs_human",
    id: "fixture-line-2",
    choices: approveOrReject,
    details: { title: "Poster", what: "Send the new poster to the printer?" },
  }),
  line("03:00", {
    agent: "planner",
    request: "LETTER-1",
    step: "report",
    what: "The welcome letter is ready to read",
    status: "result_ready",
    id: "fixture-line-6",
  }),
  line("04:00", { agent: "builder", request: "BOX-7", step: "fix", what: "Cutting the new box shapes", id: "fixture-line-3" }),
  line("05:00", {
    agent: "checker",
    request: "PRICE-2",
    step: "gate",
    what: "Raise the price of the big box?",
    status: "needs_human",
    urgent: true,
    id: "fixture-line-4",
    choices: approveOrReject,
    details: { title: "Price", what: "Raise the price of the big box?" },
  }),
  line("06:30", { agent: "planner", request: "PLAN-1", what: "Booked the next delivery", id: "fixture-line-5" }),
] as const;

/** Starts a test hub's record from nothing but the invented lines. */
export function seedFixtureRecord(databasePath: string): void {
  rmSync(dirname(databasePath), { recursive: true, force: true });
  mkdirSync(dirname(databasePath), { recursive: true });
  const store = openHubStore(databasePath);
  try {
    const refused = store.addLines(FIXTURE_LINES).filter((result) => !result.ok);
    if (refused.length > 0) throw new Error(`The test village has lines the checker refuses: ${JSON.stringify(refused)}`);
  } finally {
    store.close();
  }
}

if (process.argv[1]?.endsWith("fixture-village.ts") && process.argv[2]) seedFixtureRecord(process.argv[2]);
