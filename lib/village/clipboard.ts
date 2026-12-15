import { drawSprite } from "./engine/draw";
import { spriteFromRows } from "./engine/sprite";
import type { Surface } from "./engine/surface";
import type { Drawable } from "./plaza/draw";
import { desk, type Rect } from "./plaza/layout";

// The clipboard on the human's desk, and the build board it opens: one row per
// project, read from that project's PLAN.md. Safe for the browser: nothing
// here opens a file. The plans are read in `lib/hub/plans-on-disk.ts`, which
// only the hub's own commands use. Nothing anywhere writes to a plan.

// ---- On the pixel desk ----

// A board with a metal clip at its top, and a sheet showing two bars, one longer than the other.
// It is propped against the foot of the computer, which is why it can stand a little taller than the table is deep.
const clipboardSprite = spriteFromRows(
  [
    "..kik..",
    "kkiiikk",
    "kycccyk",
    "kyGGGyk",
    "kycccyk",
    "kyllcyk",
    "kyyyyyk",
    "kkkkkkk",
  ],
  // Wood, not clay: a clay board would vanish into the clay table top.
  { k: "ink", y: "wood", i: "mist", c: "cream", G: "grass", l: "lamp" },
);

/** The clipboard's own pixels: the focus mark goes round these. */
export const clipboardBounds: Rect = {
  x: desk.clipboardSpot.x - (clipboardSprite.width - 1) / 2,
  y: desk.clipboardSpot.y - clipboardSprite.height + 1,
  width: clipboardSprite.width,
  height: clipboardSprite.height,
};

export function drawClipboard(surface: Surface): void {
  drawSprite(surface, clipboardSprite, clipboardBounds.x, clipboardBounds.y);
}

/** Same foot as the desk: listed after the desk, it is drawn lying on the table, and anyone nearer still covers it. */
export const clipboardOnTheDesk: Drawable = { footY: desk.footY, draw: drawClipboard };

// ---- Reading one plan ----

/** "waiting" is built but not yet tried by the owner: not done, and not the crew's next job. */
export type StepState = "done" | "current" | "waiting" | "not yet";

/** A step as its plan names it: "12" and "Decisions from the desk". */
export type StepName = { number: string; name: string };

export type PlanStep = StepName & { state: StepState };

export type PlanProgress = {
  total: number;
  done: number;
  /** Every step in the plan's own order. */
  steps: StepState[];
  /** The steps the plan marks as being worked on now. Usually one; none when the plan marks none. */
  currentSteps: StepName[];
};

const STEP_NUMBER = String.raw`\d+(?:\.\d+)*[a-z]?`;
// - [x] **Step 3: Hub store**
const CHECKBOX_STEP = new RegExp(String.raw`^ {0,3}[-*+] +\[([ xX])\] +(\*\*)?Step +(${STEP_NUMBER}) *[:.] *(\S.*)$`);
// ### 3. Hub store
const HEADING_STEP = new RegExp(String.raw`^#{2,6} +(?:Step +)?(${STEP_NUMBER}) *[.:)] *(\S.*)$`);
const ANY_HEADING = /^#{1,6}(?: |$)/;
// - **Status:** current
const STATUS_LINE = /^\s*(?:[-*+] +)?(?:\*\*Status:?\*\*:?|Status:) *(\S.*)$/;
const CODE_FENCE = /^ {0,3}(?:```|~~~)/;
// Steps the owner took off the plan: never counted, never offered as what's next.
export const SET_ASIDE_STATUS =
  /^(?:dropped|superseded|parked|cancell?ed|cut|skipped|abandoned|replaced|moved|later|deferred|someday|on hold|won'?t do|wontfix)\b/;
const CURRENT_STATUS = /^(?:current|in[ -]progress|building|started)\b/;
const WAITING_STATUS = /^built\b|\bwaiting on\b|\bneeds? (?:keani|you|the owner)\b/;
// Where a plan has no status line, a step can still say it in a bold lead line ("**Built 2026-12-07, not pushed:**")
// or at the end of its heading ("Crew review fixes (Keani 2026-12-04, built)").
const BOLD_LEAD_STATUS = /^\s*\*\*(done|built|dropped|superseded|parked|later|moved)\b/i;
// An unmarked heading under one of these is an idea, not a step.
const SET_ASIDE_SECTION = /^#{1,6} +(?:later|parked|ideas?|after\b|someday|backlog|not planned|calls to review|notes)/i;
const HEADING_TAIL_STATUS = /[(,]\s*(done|built|dropped|superseded|parked|later|moved)\s*\)\s*$/i;

function withoutMarkup(words: string): string {
  return words
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+#+\s*$/, "")
    .trim();
}

type StepBeingRead = StepName & {
  isTicked: boolean;
  status: string | null;
  isBox: boolean;
  isHeading?: boolean;
  isInSetAsideSection?: boolean;
};

function headingLevel(line: string): number {
  return /^#+/.exec(line)?.[0].length ?? 0;
}

/**
 * The steps of a plan, in its own order. Two ways of writing a step are
 * understood: a ticked or unticked box whose words start "Step 3: ...", and a
 * numbered heading. Either has a status line under it. Only a plan of boxes
 * that has no status lines at all is read by its ticks alone. Other boxes and
 * headings (a "Later" list, a note about "Step 3" among the calls to review)
 * are not steps, and neither is anything inside a code block.
 */
export function stepsOfPlan(planText: string): PlanStep[] {
  const found: StepBeingRead[] = [];
  let open: StepBeingRead | null = null;
  let insideCode = false;
  let setAsideLevel: number | null = null;

  for (const line of planText.split(/\r?\n/)) {
    if (CODE_FENCE.test(line)) {
      insideCode = !insideCode;
      continue;
    }
    if (insideCode) continue;

    if (ANY_HEADING.test(line)) {
      const level = headingLevel(line);
      if (setAsideLevel !== null && level <= setAsideLevel) setAsideLevel = null;
      if (setAsideLevel === null && SET_ASIDE_SECTION.test(line)) setAsideLevel = level;
    }

    const box = CHECKBOX_STEP.exec(line);
    const heading = box ? null : HEADING_STEP.exec(line);
    if (box) {
      const [, tick, bold, number, rest] = box;
      const boldEnds = bold ? rest.indexOf("**") : -1;
      const name = withoutMarkup(boldEnds >= 0 ? rest.slice(0, boldEnds) : rest);
      open = name === "" ? null : { number, name, isTicked: tick !== " ", status: null, isBox: true };
    } else if (heading) {
      const name = withoutMarkup(heading[2]);
      const tail = HEADING_TAIL_STATUS.exec(name);
      open = name === "" ? null : { number: heading[1], name, isTicked: false, status: tail ? tail[1].toLowerCase() : null, isBox: false, isHeading: true, isInSetAsideSection: setAsideLevel !== null };
    } else if (ANY_HEADING.test(line)) {
      open = null;
      continue;
    } else {
      const status = STATUS_LINE.exec(line) ?? BOLD_LEAD_STATUS.exec(line);
      if (status && open && open.status === null) open.status = withoutMarkup(status[1]).toLowerCase();
      continue;
    }
    if (open) found.push(open);
  }

  const planHasStatusLines = found.some((step) => step.status !== null);
  // In a plan of status lines, a numbered heading the owner never marked is still a step, just not done.
  return found
    .filter((step) => step.status !== null || (step.isBox && !planHasStatusLines) || (step.isHeading && planHasStatusLines && !step.isInSetAsideSection))
    .filter((step) => !SET_ASIDE_STATUS.test(step.status ?? ""))
    .map(({ number, name, isTicked, status }) => {
      const words = status ?? "";
      const isDone = isTicked || /^done\b/.test(words);
      const isCurrent = !isDone && CURRENT_STATUS.test(words);
      const isWaiting = !isDone && !isCurrent && WAITING_STATUS.test(words);
      return { number, name, state: isDone ? "done" : isCurrent ? "current" : isWaiting ? "waiting" : "not yet" };
    });
}

/** The numbers of a plan, or null when no step can be found in it: the hub never guesses. */
export function progressOfPlan(planText: string): PlanProgress | null {
  const steps = stepsOfPlan(planText);
  if (steps.length === 0) return null;
  return {
    total: steps.length,
    done: steps.filter((step) => step.state === "done").length,
    steps: steps.map((step) => step.state),
    currentSteps: steps
      .filter((step) => step.state === "current")
      .map(({ number, name }) => ({ number, name })),
  };
}

/** Step numbers the plan uses more than once, so a number alone can't name a step. */
export function repeatedNumbersOf(steps: readonly StepName[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { number } of steps) (seen.has(number) ? repeated : seen).add(number);
  return [...repeated];
}

// ---- The board ----

/** Names one folder whose direct subfolders are the projects, each with a PLAN.md at its top. */
export const HUB_PLANS_FOLDER_VARIABLE = "HUB_PLANS_FOLDER";

/** The folder of projects the hub was told about, or null when it was told about none. */
export function plansFolderFrom(environment: Record<string, string | undefined>): string | null {
  const chosen = environment[HUB_PLANS_FOLDER_VARIABLE];
  return chosen === undefined || chosen.trim() === "" ? null : chosen.trim();
}

/** The name this hub's own plan goes by on the board. */
export const THIS_HUB = "agent-hub";

export type BoardRow =
  | ({ project: string; plan: "read" } & PlanProgress)
  /** "missing": no plan file. "not understood": a file with no steps the hub can find. "unreadable": a file the hub can't open. */
  | { project: string; plan: "missing" | "not understood" | "unreadable" };

export type BuildBoard = {
  /** "this hub only": the hub was told about no folder of projects, so it shows its own plan. */
  from: "plans folder" | "this hub only";
  /** True when the folder the hub was told about can't be opened. The board is empty then. */
  cannotOpenFolder: boolean;
  projects: BoardRow[];
};

export function boardRowFor(project: string, planText: string): BoardRow {
  const progress = progressOfPlan(planText);
  return progress ? { project, plan: "read", ...progress } : { project, plan: "not understood" };
}

export function stepsDoneWords(done: number, total: number): string {
  return `${done} of ${total} ${total === 1 ? "step" : "steps"} done`;
}

export const THIS_HUB_ONLY_WORDS =
  "Only this hub's own plan is on the board. The hub hasn't been told where your other projects are.";
export const CANNOT_OPEN_FOLDER_WORDS =
  "The hub can't open the folder it was told your projects are in, so the board is empty.";
export const NO_PROJECTS_WORDS = "There are no projects in the folder the hub was told about.";

// ---- The whiteboard inside each house ----

/** The whiteboard lists this many of a plan's steps still to do, at most. */
export const WHITEBOARD_LINES_AT_MOST = 5;

export type WhiteboardLine = StepName & { isCurrent: boolean };

/** What one house's whiteboard shows. `lines` is null when the house has no plan the hub can read. */
export type HouseWhiteboard = { project: string; lines: WhiteboardLine[] | null };

/**
 * The steps a plan still has to do, for a house's whiteboard: the ones being
 * worked on first, then the rest in the plan's own order. An empty list is a
 * finished plan; null is a plan with no steps the hub can find.
 */
export function whiteboardLinesOf(planText: string): WhiteboardLine[] | null {
  const steps = stepsOfPlan(planText);
  if (steps.length === 0) return null;
  const toDo = steps.filter((step) => step.state === "current" || step.state === "not yet");
  const current = toDo.filter((step) => step.state === "current");
  const rest = toDo.filter((step) => step.state !== "current");
  return [...current, ...rest]
    .slice(0, WHITEBOARD_LINES_AT_MOST)
    .map(({ number, name, state }) => ({ number, name, isCurrent: state === "current" }));
}
