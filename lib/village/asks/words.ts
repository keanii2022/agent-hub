import type { DecisionOutcome } from "../../decisions/words";

// What the agent says back once a stamp is pressed: short, plain, in the
// village. The project's answer wins (H2), and its own reason is shown as is.

export type AfterAnswer = {
  words: string;
  /** True when the project took it. */
  wasTaken: boolean;
};

/** What the hub adds when an EDIT or HOLD note went back to the agent for rework (step 136). */
export type SentBackWords = { sentBack?: { words: string } };

export function wordsAfterAnswer(outcome: (DecisionOutcome & SentBackWords) | "unreachable", project: string): AfterAnswer {
  if (outcome === "unreachable") return { words: "Can't reach the hub. Nothing was sent.", wasTaken: false };
  if (outcome.outcome === "accepted" && typeof outcome.sentBack?.words === "string") return { words: outcome.sentBack.words, wasTaken: true };
  switch (outcome.outcome) {
    case "accepted":
      return { words: `Done. ${project} took it.`, wasTaken: true };
    case "refused_by_project":
      return { words: `${project} said no: ${outcome.answer.reason ?? "it gave no reason."}`, wasTaken: false };
    case "no_answer":
      return { words: `No reply from ${project}. It won't be sent twice.`, wasTaken: false };
    case "door_down":
      return { words: `${project}'s door is shut. Nothing was sent; decide it in ${project} itself.`, wasTaken: false };
    case "already_decided":
      return { words: "You already answered this one.", wasTaken: false };
    case "no_door":
      return { words: noDoorWordsFor(project), wasTaken: false };
    default:
      return { words: outcome.words, wasTaken: false };
  }
}

/**
 * True when the hub has this ask's one decision on record (H6), whatever the
 * project said: its "!" clears at once, and it is never offered again.
 */
export function answerIsOnRecord(outcome: DecisionOutcome | "unreachable"): boolean {
  return outcome !== "unreachable" && "answer" in outcome;
}

export function noDoorWordsFor(project: string): string {
  return `${project} can't take answers from here yet.`;
}

export const NOTE_NEEDED = "Write a note first. Nothing was sent.";

/** The line on a fresh card that came back from the owner's note: "v2, from your note: …". */
export function redraftWords(redraft: { version: number; note: string } | null | undefined): string {
  if (redraft === null || redraft === undefined) return "";
  return `v${redraft.version}, from your note: ${redraft.note}`;
}

/** The name of the button over an asker, for the keyboard and a screen reader. */
export function askerButtonWords(from: string, project: string, count: number): string {
  const asks = count === 1 ? "an ask" : `${count} asks`;
  return `${from} at ${project} has ${asks} for you`;
}
