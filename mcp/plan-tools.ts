import { projectFoldersOf, projectPlanOf, type PlansOnDisk, type ProjectPlan } from "../app/api/clipboard/plans-on-disk";
import {
  CANNOT_OPEN_FOLDER_WORDS,
  NO_PROJECTS_WORDS,
  THIS_HUB_ONLY_WORDS,
} from "../lib/village/clipboard";
import { tickedPlan, writePlan, type TickTo } from "./tick-plan";

// build-board's `board`, `steps` and `tick`, with the same inputs and answers.
// Plans are found the way the whiteboard finds them: the project's PLAN.md,
// then docs/PLAN.md, through the hub's one plan reader.

export type PlanToolHub = { plans: () => PlansOnDisk };

type PlanToolAnswer = { text: string; refused: boolean };

type PlanShelf = { notes: string[]; projects: ProjectPlan[] };

function readShelf(hub: PlanToolHub): PlanShelf {
  const { from, cannotOpenFolder, projects } = projectFoldersOf(hub.plans());
  const notes: string[] = [];
  if (from === "this hub only") notes.push(THIS_HUB_ONLY_WORDS);
  if (cannotOpenFolder) notes.push(CANNOT_OPEN_FOLDER_WORDS);
  else if (projects.length === 0) notes.push(NO_PROJECTS_WORDS);
  return { notes, projects: projects.map(({ project, folder }) => projectPlanOf(project, folder)) };
}

/** Matches a project by name, loosely ("approval" finds approval-desk), like build-board. */
function findProject(shelf: PlanShelf, asked: unknown): ProjectPlan | null {
  const wanted = (typeof asked === "string" ? asked : "").trim().toLowerCase();
  if (wanted === "") return null;
  return (
    shelf.projects.find(({ project }) => project.toLowerCase() === wanted) ??
    shelf.projects.find(({ project }) => project.toLowerCase().includes(wanted)) ??
    null
  );
}

function noSuchProject(shelf: PlanShelf, asked: unknown): PlanToolAnswer {
  const known = shelf.projects.map(({ project }) => project).join(", ") || "none";
  return { text: `There is no project called ${JSON.stringify(asked ?? "")}. Projects: ${known}.`, refused: true };
}

function summaryLine({ project, plan }: ProjectPlan): string {
  if (plan === "unreadable") return `${project}: its plan can't be opened`;
  if (plan === "missing" || plan.steps.length === 0) return `${project}: no plan yet`;
  const done = plan.steps.filter((step) => step.state === "done").length;
  const state = done === plan.steps.length ? "DONE" : `${done}/${plan.steps.length}`;
  const current = plan.steps.filter((step) => step.state === "current").map((step) => `${step.number}. ${step.name}`);
  return `${project}: ${state}${current.length > 0 ? ` · next: ${current.join(", ")}` : ""}`;
}

const STEP_MARKS = { done: "[x]", current: "[>]", "not yet": "[ ]" } as const;

export const boardTool = {
  name: "board",
  description:
    "The build board: every project with progress and the step it is on now. Call this for 'where am I' / 'what am I on'. Only reads.",
  inputSchema: { type: "object", properties: {} },
  call(hub: PlanToolHub): PlanToolAnswer {
    const shelf = readShelf(hub);
    return { text: [...shelf.notes, ...shelf.projects.map(summaryLine)].join("\n"), refused: false };
  },
};

export const stepsTool = {
  name: "steps",
  description: "One project's full step list with [x] done, [>] current, [ ] still to come. Only reads.",
  inputSchema: {
    type: "object",
    properties: { project: { type: "string", description: "project name, e.g. agent-hub" } },
    required: ["project"],
  },
  call(hub: PlanToolHub, input: Record<string, unknown>): PlanToolAnswer {
    const shelf = readShelf(hub);
    const found = findProject(shelf, input.project);
    if (found === null) return noSuchProject(shelf, input.project);
    const { project, plan } = found;
    if (plan === "unreadable") return { text: `${project}'s plan can't be opened.`, refused: true };
    if (plan === "missing" || plan.steps.length === 0) return { text: `${project} has no steps (no PLAN.md).`, refused: false };
    const done = plan.steps.filter((step) => step.state === "done").length;
    const lines = plan.steps.map((step) => `${STEP_MARKS[step.state]} ${step.number}. ${step.name}`);
    return { text: [`${project} (${done}/${plan.steps.length})`, ...lines].join("\n"), refused: false };
  },
};

export const tickTool = {
  name: "tick",
  description:
    "The owner ticks a project's step done in its PLAN.md (the next open step becomes current). undo=true puts it back. Changes nothing else.",
  inputSchema: {
    type: "object",
    properties: {
      project: { type: "string" },
      step: { type: "string", description: 'the step number as shown by steps, e.g. "3"' },
      undo: { type: "boolean" },
    },
    required: ["project", "step"],
  },
  call(hub: PlanToolHub, input: Record<string, unknown>): PlanToolAnswer {
    const shelf = readShelf(hub);
    const found = findProject(shelf, input.project);
    if (found === null) return noSuchProject(shelf, input.project);
    const { project, plan } = found;
    if (typeof plan === "string") return { text: `${project} has no plan to tick, so nothing was changed.`, refused: true };

    const number = typeof input.step === "string" || typeof input.step === "number" ? String(input.step).trim() : "";
    const step = plan.steps.find((known) => known.number === number);
    if (step === undefined) {
      const known = plan.steps.map((known) => known.number).join(", ");
      return { text: `${project} has no step ${JSON.stringify(number)}. Steps: ${known}.`, refused: true };
    }

    const to: TickTo = input.undo === true ? "pending" : "done";
    const ticked = tickedPlan(plan.text, number, to);
    if (ticked === null) return { text: `Step ${number} couldn't be found in ${plan.path}, so nothing was changed.`, refused: true };
    try {
      writePlan(plan.path, ticked);
    } catch {
      return { text: `${project}'s plan couldn't be written, so nothing was changed.`, refused: true };
    }
    const word = to === "done" ? "done" : "back to pending";
    return {
      text: `${project} step ${number} (${step.name}) marked ${word}. The board and the whiteboard show it on their next refresh.`,
      refused: false,
    };
  },
};
