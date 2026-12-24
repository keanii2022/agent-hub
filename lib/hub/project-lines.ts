import type { PlanStep, StepName } from "../village/clipboard";

/** The three lines over a project's chat (step 178): what's being built now, what comes after, what got finished last. */

/** `step` is null when there's nothing left to build. `words` is the sentence after the step: who's on it. */
export type NowLine = { step: string | null; name: string | null; who: string | null; words: string };
export type NextLine = { step: string; name: string };
export type LastDoneLine = { step: string; name: string; at: string | null };
export type ProjectLines = { now: NowLine; next: NextLine | null; lastDone: LastDoneLine | null } | { none: true };

/** `at` is null when nothing on record says when the step was finished. */
export type FinishedStep = StepName & { at: string | null };

export type ProjectLinesInput = {
  steps: readonly PlanStep[];
  /** The crew member answering in the project's chat right now, by the name the chat calls them. */
  answering: string | null;
  /** What else runs in the project with no single name on it, such as "polishing a side copy". */
  doing: string | null;
  /** The step the project's history says was finished last; null when it can't say, and the plan's own order decides. */
  finished: FinishedStep | null;
};

const EVERY_STEP_DONE = "Every step is done.";

function whoWordsOf({ answering, doing }: ProjectLinesInput): string | null {
  if (answering !== null) return `${answering} is on it.`;
  return doing === null ? null : `The crew is ${doing}.`;
}

/** Where the plan stands: the step it marks current, else the first one not started, else one built and waiting on the owner. */
function nowIndexOf(steps: readonly PlanStep[]): number {
  for (const state of ["current", "not yet", "waiting"] as const) {
    const index = steps.findIndex((step) => step.state === state);
    if (index !== -1) return index;
  }
  return -1;
}

function lastDoneOf({ steps, finished }: ProjectLinesInput): LastDoneLine | null {
  if (finished !== null) return { step: finished.number, name: finished.name, at: finished.at };
  const last = steps.findLast((step) => step.state === "done");
  return last === undefined ? null : { step: last.number, name: last.name, at: null };
}

export function projectLinesOf(input: ProjectLinesInput): ProjectLines {
  const { steps, answering } = input;
  if (steps.length === 0) return { none: true };
  const whoWords = whoWordsOf(input);
  const lastDone = lastDoneOf(input);
  const nowIndex = nowIndexOf(steps);
  const current = steps[nowIndex];
  if (current === undefined) {
    const words = whoWords === null ? EVERY_STEP_DONE : `${EVERY_STEP_DONE} ${whoWords}`;
    return { now: { step: null, name: null, who: answering, words }, next: null, lastDone };
  }
  const idleWords = current.state === "waiting" ? "Built, waiting on you." : "Nobody's on it right now.";
  const after = steps.slice(nowIndex + 1).find((step) => step.state === "current" || step.state === "not yet");
  return {
    now: { step: current.number, name: current.name, who: answering, words: whoWords ?? idleWords },
    next: after === undefined ? null : { step: after.number, name: after.name },
    lastDone,
  };
}

/**
 * The steps done in the newer plan and not in the older one. A step counts as
 * the same one by its number or its name, so renaming or renumbering a
 * finished step doesn't make it look freshly finished.
 */
export function newlyDoneIn(newer: readonly PlanStep[], older: readonly PlanStep[]): PlanStep[] {
  const wasDone = older.filter((step) => step.state === "done");
  return newer.filter((step) => step.state === "done" && !wasDone.some((old) => old.number === step.number || old.name === step.name));
}
