import type { FeedLine } from "./format";

// Kept apart from the crew translator, which reads files: the village, drawn
// in a browser, tells crew lines apart too.

/** The name the crew feed goes by among the hub's real feeds. No house has it. */
export const CREW_FEED_NAME = "build-board crew list";

/** Every crew line carries this in its details, so it can be told apart from a project's own lines. */
export const CREW_LINE_DETAILS = { from: CREW_FEED_NAME } as const;

export function isCrewLine(line: Pick<FeedLine, "details">): boolean {
  const details = line.details;
  return typeof details === "object" && details !== null && !Array.isArray(details) && details.from === CREW_FEED_NAME;
}
