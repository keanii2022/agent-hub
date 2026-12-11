import { stepsDoneWords, type PlanStep } from "../../lib/village/clipboard";
import { projectPlanOf } from "../../lib/hub/plans-on-disk";

// Step 60e: the house's plan basics, handed to every reply in its appended
// context. On a Mac whose home folder name ends in a dot ("/Users/enigma."),
// Claude Code's own path-safety check asks before every Read of a file in the
// house, whatever the allow rules say, relative path or not (the step 60e
// diagnostic run). With these basics an agent can answer "what's next" or
// "what could go wrong" without a Read the owner has to click through.

/** The brief is at most this many letters, so a 100 KB plan never floods the prompt. */
export const PLAN_BRIEF_LETTERS_AT_MOST = 1500;
const GOAL_LETTERS_AT_MOST = 220;
const CURRENT_AT_MOST = 3;
const BRIEF_CLOSING = "Answer what's next, what's left or what could go wrong from this. Read PLAN.md only when you need more than it says.";

const STEP_LINE = (number: string) => {
  const escaped = number.replace(/\./g, "\\.");
  return new RegExp(String.raw`^(?:#{2,6} +(?:Step +)?${escaped} *[.:)]|\s{0,3}[-*+] +\[[ xX]\] +(?:\*\*)?Step +${escaped} *[:.])`);
};
const ANY_STEP_OR_HEADING = /^(?:#{1,6}(?: |$)|\s{0,3}[-*+] +\[[ xX]\] +(?:\*\*)?Step +\d)/;
const STATUS_LINE = /^\s*(?:[-*+] +)?(?:\*\*Status:?\*\*:?|Status:)/;
const GOAL_LINE = /^\s*(?:[-*+] +)?(?:\*\*)?(?:Goal|Scope)(?:\*\*)?:?(?:\*\*)? */i;

function cut(text: string, letters: number): string {
  return text.length <= letters ? text : `${text.slice(0, letters - 1)}…`;
}

function plain(line: string): string {
  return line.replace(/^\s*[-*+] +/, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
}

/** The step's goal in one line: its Goal or Scope line, else the first line under it that isn't its status. */
export function goalOf(lines: readonly string[], step: PlanStep): string | null {
  const at = lines.findIndex((line) => STEP_LINE(step.number).test(line));
  if (at < 0) return null;
  const body: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (ANY_STEP_OR_HEADING.test(line)) break;
    if (line.trim() !== "" && !STATUS_LINE.test(line)) body.push(line);
  }
  const chosen = body.find((line) => GOAL_LINE.test(line)) ?? body[0];
  return chosen === undefined ? null : cut(plain(chosen.replace(GOAL_LINE, "")), GOAL_LETTERS_AT_MOST);
}

function stepLines(lines: readonly string[], step: PlanStep): string[] {
  const goal = goalOf(lines, step);
  return [`- Step ${step.number}: ${step.name}`, ...(goal === null ? [] : [`  Goal: ${goal}`])];
}

/** How many steps aren't done yet, as the brief counts them: what a Parallel run would build. */
export function stepsLeftOf(steps: readonly PlanStep[]): number {
  return steps.filter((step) => step.state !== "done").length;
}

/** The brief from a plan's text and its steps; "" when there are no steps to tell about. */
export function planBriefFrom(text: string, steps: readonly PlanStep[]): string {
  if (steps.length === 0) return "";
  const lines = text.split(/\r?\n/);
  const done = steps.filter((step) => step.state === "done").length;
  const current = steps.filter((step) => step.state === "current");
  const next = steps.find((step) => step.state === "not yet");
  const parts = [`The house's plan right now (from its PLAN.md): ${stepsDoneWords(done, steps.length)}.`];
  if (current.length > 0) {
    parts.push(`Current step${current.length === 1 ? "" : "s"}${current.length > CURRENT_AT_MOST ? ` (first ${CURRENT_AT_MOST} of ${current.length})` : ""}:`);
    for (const step of current.slice(0, CURRENT_AT_MOST)) parts.push(...stepLines(lines, step));
  } else if (done < steps.length) {
    parts.push("No step is marked current.");
  }
  if (next !== undefined) parts.push("Next step not done yet:", ...stepLines(lines, next));
  if (done === steps.length) parts.push("Every step is done.");
  return `${cut(parts.join("\n"), PLAN_BRIEF_LETTERS_AT_MOST - BRIEF_CLOSING.length - 1)}\n${BRIEF_CLOSING}`;
}

/** The brief for the house in `folder`; "" when it has no plan the hub can read. */
export function planBriefOf(project: string, folder: string): string {
  const { plan } = projectPlanOf(project, folder);
  return typeof plan === "string" ? "" : planBriefFrom(plan.text, plan.steps);
}
