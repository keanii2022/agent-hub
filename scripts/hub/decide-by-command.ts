import { decideAtTheDesk, type DecisionDesk } from "../../lib/decisions/decide";
import { LONGEST_DESK_REQUEST } from "../../lib/decisions/from-the-desk";
import { NOT_UNDERSTOOD_WORDS, type DecisionOutcome } from "../../lib/decisions/words";

// What `npm run hub:decide` does with its argument, kept apart from opening
// the record so the decision rule tests can run it against their own hub.

export const RECORD_UNREADABLE_WORDS = "The hub couldn't read its own record, so nothing was sent. Nothing has changed.";

/**
 * Takes exactly one argument: what a desk button sends, as JSON. Everything
 * after that is the web desk's own decision writer, so the command refuses
 * whatever the web desk refuses.
 */
export async function decideByCommand(desk: DecisionDesk, args: readonly string[]): Promise<DecisionOutcome> {
  if (args.length !== 1 || args[0].length > LONGEST_DESK_REQUEST) {
    return { outcome: "not_understood", words: NOT_UNDERSTOOD_WORDS };
  }
  let sent: unknown;
  try {
    sent = JSON.parse(args[0]);
  } catch {
    return { outcome: "not_understood", words: NOT_UNDERSTOOD_WORDS };
  }
  try {
    return await decideAtTheDesk(desk, sent);
  } catch {
    // The writer throws only while it is still reading: nothing was written, and nothing was sent.
    return { outcome: "not_recorded", words: RECORD_UNREADABLE_WORDS };
  }
}
