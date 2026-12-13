import { repeatedNumbersOf, type PlanStep, type StepName } from "./clipboard";

// Each house's mailbox: a short letter about the project, delivered by the
// crew once a day or when the owner presses "Send the bots". The step facts
// come from the plan every time; the crew only writes the plain-words part
// (what it is, what works, what doesn't yet), from the plan and recent commits.

/** What the crew writes, in plain words. */
export type CrewWords = { what: string | null; youCan: string[]; cantYet: string[] };

export type MailLetter = CrewWords & {
  project: string;
  /** When the crew delivered it, ISO. */
  writtenAt: string;
  /** Built steps waiting on the owner to try them, "51. Lock the box". */
  waitingOnYou: string[];
  now: string | null;
  next: string[];
  done: number;
  total: number;
  /** "The plan has two Step 65s", when it does. */
  planNotes: string[];
};

export type Mailbox = {
  project: string;
  letter: MailLetter | null;
  /** The bots are out writing this house's letter right now. */
  fetching: boolean;
};

export const MAIL_ITEMS_AT_MOST = 2;
const NEXT_AT_MOST = 3;

function stepWords(step: StepName): string {
  return `${step.number}. ${step.name.replace(/\s*\([^()]*\)\s*$/, "")}`;
}

export function letterOf(project: string, steps: readonly PlanStep[], words: CrewWords, writtenAt: Date): MailLetter {
  const now = steps.find((step) => step.state === "current") ?? null;
  return {
    project,
    writtenAt: writtenAt.toISOString(),
    ...words,
    waitingOnYou: steps.filter((step) => step.state === "waiting").map(stepWords),
    now: now && stepWords(now),
    next: steps.filter((step) => step.state === "not yet").slice(0, NEXT_AT_MOST).map(stepWords),
    done: steps.filter((step) => step.state === "done").length,
    total: steps.length,
    planNotes: repeatedNumbersOf(steps).map((number) => `The plan has more than one Step ${number}.`),
  };
}

/**
 * The plan's own opening words: the first paragraph under its title that is
 * plain text, not a heading, a status, a list or a quote. Used when the crew
 * can't be reached.
 */
export function openingWordsOf(planText: string): string | null {
  const paragraphs = planText.split(/\r?\n\s*\r?\n/);
  for (const paragraph of paragraphs) {
    const text = paragraph.trim();
    if (text === "" || /^(#|>|[-*+] |\d+\. |\||```|~~~|<|\*\*Status)/.test(text)) continue;
    const words = text.replace(/\s+/g, " ").replace(/\*\*|__|`/g, "");
    return words.length > 280 ? `${words.slice(0, 277).trimEnd()}...` : words;
  }
  return null;
}

/** Without the crew: the plan's opening words, and nothing guessed about what works. */
export function planOnlyWords(planText: string): CrewWords {
  return { what: openingWordsOf(planText), youCan: [], cantYet: [] };
}

export const CREW_SYSTEM_PROMPT = [
  "You write a short letter about one software project for its owner, a creator, not an engineer.",
  "You get the project's plan and its latest commits. Trust the commits over the plan when they disagree: the plan can be out of date.",
  'Answer with JSON only, no fences: {"what": string, "youCan": string[], "cantYet": string[]}.',
  "what: one short plain sentence, under 20 words, on what the project is today.",
  `youCan: up to ${MAIL_ITEMS_AT_MOST} things the owner can actually do or use with it right now.`,
  `cantYet: up to ${MAIL_ITEMS_AT_MOST} things it can't do yet, or that are blocked (on a key, an account, the owner's test).`,
  "Each item under 8 words. Short plain words, no jargon, no file names, no step numbers. Never invent features the plan and commits don't show.",
].join("\n");

/** Everything the crew reads, in one message: kept small so a cheap model answers in one turn. */
export function crewBriefOf(project: string, planText: string, steps: readonly PlanStep[], commits: string[], readme: string | null): string {
  const listed = (state: PlanStep["state"], atMost: number) =>
    steps
      .filter((step) => step.state === state)
      .slice(-atMost)
      .map(stepWords);
  const lines = [
    `Project: ${project}`,
    "",
    "Plan opening:",
    openingWordsOf(planText) ?? "(none)",
    "",
    `Steps done: ${steps.filter((step) => step.state === "done").length} of ${steps.length}. Latest done:`,
    ...listed("done", 8).map((words) => `- ${words}`),
    "Being worked on:",
    ...listed("current", 3).map((words) => `- ${words}`),
    "Built, waiting on the owner to try:",
    ...listed("waiting", 6).map((words) => `- ${words}`),
    "Not done yet:",
    ...steps.filter((step) => step.state === "not yet").slice(0, 6).map((step) => `- ${stepWords(step)}`),
    "",
    "Latest commits, newest first:",
    ...(commits.length === 0 ? ["(none)"] : commits.map((subject) => `- ${subject}`)),
  ];
  if (readme !== null) lines.push("", "README start:", readme);
  return lines.join("\n");
}

// The prompt asks for short words; these catch an answer that ignores it, so the card stays a glance.
const WHAT_AT_MOST = 140;
const ITEM_AT_MOST = 60;

function clipped(text: string, most: number): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > most / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function shortList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && item.trim() !== "")
    .map((item) => clipped(item.trim(), ITEM_AT_MOST))
    .slice(0, MAIL_ITEMS_AT_MOST);
}

/** The crew's answer, or null when it isn't the JSON asked for. */
export function crewWordsFrom(answer: string): CrewWords | null {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(answer.slice(start, end + 1));
    if (typeof parsed !== "object" || parsed === null) return null;
    const { what, youCan, cantYet } = parsed as Record<string, unknown>;
    const words = {
      what: typeof what === "string" && what.trim() !== "" ? clipped(what.trim(), WHAT_AT_MOST) : null,
      youCan: shortList(youCan),
      cantYet: shortList(cantYet),
    };
    // An empty answer is no answer: the plan's own opening words beat a blank letter.
    return words.what === null && words.youCan.length === 0 && words.cantYet.length === 0 ? null : words;
  } catch {
    return null;
  }
}

export function looksLikeLetter(value: unknown): value is MailLetter {
  if (typeof value !== "object" || value === null) return false;
  const letter = value as Record<string, unknown>;
  return typeof letter.project === "string" && typeof letter.writtenAt === "string" && Array.isArray(letter.youCan);
}
