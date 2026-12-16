import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import type { PlanStep } from "../../lib/village/clipboard";
import { asyncCommandRunner, type AsyncCommandRunner } from "./chat-status";

// Step 140: the card a tapped house opens on. Where the project is at, read from
// its own PLAN.md, git and Claude Code's session files. Nothing is guessed: a
// piece the hub can't read comes back null and the phone says it's missing.

export type CardStep = { number: string; name: string; state: PlanStep["state"] };

export type ProjectCard = {
  project: string;
  /** One plain line on where the project is, from its plan. */
  where: string | null;
  lastBuilt: { words: string; at: string } | null;
  /** The next steps not done yet, the ones being built first; at most three. */
  left: CardStep[] | null;
  steps: { done: number; total: number } | null;
  /** From the first commit to today, counting both ends, and the days with a commit. */
  days: { building: number; active: number; since: string } | null;
  sessions: number | null;
  doneMeans: string | null;
};

const LEFT_SHOWN = 3;
const DONE_MEANS_LETTERS_AT_MOST = 280;
const NOTES_BYTES_AT_MOST = 200_000;

function stepWords(step: CardStep): string {
  return `step ${step.number}, ${step.name}`;
}

/** The plan's own words for where it stands: the step being built, the one waiting on the owner, or what's next. */
export function whereLineOf(steps: readonly PlanStep[]): string | null {
  if (steps.length === 0) return null;
  const left = steps.filter((step) => step.state !== "done");
  if (left.length === 0) return `All ${steps.length} steps are done.`;
  const building = left.filter((step) => step.state === "current");
  if (building.length === 1) return `Building ${stepWords(building[0])}.`;
  if (building.length > 1) {
    const numbers = building.map((step) => step.number);
    return `Building steps ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}.`;
  }
  const waiting = left.find((step) => step.state === "waiting");
  if (waiting !== undefined) return `Waiting on you: ${stepWords(waiting)}.`;
  return `Between steps. Next up is ${stepWords(left[0])}.`;
}

export function stepsLeftOf(steps: readonly PlanStep[]): CardStep[] {
  const left = steps.filter((step) => step.state !== "done");
  const building = left.filter((step) => step.state === "current");
  return [...building, ...left.filter((step) => step.state !== "current")].slice(0, LEFT_SHOWN).map(({ number, name, state }) => ({ number, name, state }));
}

const CODE_FENCE = /^\s*(```|~~~)/;
// "- [x] 1.1 Scaffold — git init, ...": numbered boxes without the word "Step", which the hub's shared reader skips.
const NUMBERED_BOX = /^ {0,3}[-*+] +\[([ xX])\] +(?:\*\*)?(?:Step +)?(\d+(?:\.\d+)*[a-z]?)[.:)]? +(\S.*)$/;
const LATER = /^## (?:Later|Parked)\b/m;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const NUMBERED_HEADING = /^\d+(?:\.\d+)*[.)]?\s/;
const STEP_LINE = /^\s*(?:[-*]\s+\[[ xX]\]\s+|#{1,6}\s+\d+(?:\.\d+)*[.)]?\s)/;
const DONE_HEADING = /\b(?:definition of done|done means|done when|first playable|mvp|goal)\b/i;
// "Goal:", "**Done means:**", "- **MVP**: ...": a label the owner wrote, then its words.
const DONE_LABEL = /^\s*(?:[-*]\s+)?(?:\*\*|__)?(definition of done|done means|done when|mvp|goal)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/i;

function plainWords(line: string): string {
  return line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clipped(words: string): string {
  return words.length <= DONE_MEANS_LETTERS_AT_MOST ? words : `${words.slice(0, DONE_MEANS_LETTERS_AT_MOST - 1).trimEnd()}…`;
}

/** Steps from a plan of numbered boxes; only asked when the shared reader found none. */
export function numberedBoxStepsOf(text: string): PlanStep[] {
  const later = LATER.exec(text);
  const steps: PlanStep[] = [];
  let insideCode = false;
  for (const line of (later === null ? text : text.slice(0, later.index)).split(/\r?\n/)) {
    if (CODE_FENCE.test(line)) insideCode = !insideCode;
    const box = insideCode ? null : NUMBERED_BOX.exec(line);
    if (box === null) continue;
    // A note in brackets up front is how it stands; the name runs to the first dash, colon or full stop, the rest is how.
    const name = plainWords(box[3]).replace(/^\([^)]*\)\s*/, "").split(/ [—–-] |: |\. /)[0].trim();
    if (name !== "") steps.push({ number: box[2], name, state: box[1] === " " ? "not yet" : "done" });
  }
  return steps;
}

/** The lines right after `from`, up to the first blank line or heading after some words. */
function paragraphAfter(lines: readonly string[], from: number): string {
  const kept: string[] = [];
  for (const line of lines.slice(from)) {
    if (HEADING.test(line) || CODE_FENCE.test(line)) break;
    if (line.trim() === "") {
      if (kept.length > 0) break;
      continue;
    }
    kept.push(plainWords(line));
  }
  return kept.filter((words) => words !== "").join(" ");
}

/**
 * What "done" means for the whole project, as its own file says it: a heading like
 * "Definition of done" or "First playable", or a "Goal:" / "Done means:" line above
 * the first step (below it, those lines belong to single steps). Null when neither is there.
 */
export function doneMeansIn(text: string): string | null {
  const lines: string[] = [];
  let insideCode = false;
  for (const line of text.split(/\r?\n/)) {
    if (CODE_FENCE.test(line)) insideCode = !insideCode;
    else if (!insideCode) lines.push(line);
  }
  let beforeSteps = true;
  for (const [index, line] of lines.entries()) {
    if (STEP_LINE.test(line)) beforeSteps = false;
    const heading = HEADING.exec(line);
    if (heading !== null) {
      const title = heading[2];
      if (!NUMBERED_HEADING.test(title) && DONE_HEADING.test(title)) {
        const words = paragraphAfter(lines, index + 1);
        if (words !== "") return clipped(words);
      }
      continue;
    }
    const label = beforeSteps ? DONE_LABEL.exec(line) : null;
    if (label === null) continue;
    const words = plainWords(label[2]) || paragraphAfter(lines, index + 1);
    if (words !== "") return clipped(words);
  }
  return null;
}

/** "2026-12-15" as a count of days, so two dates subtract without time zones getting in. */
function dayNumberOf(date: string): number | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return parts === null ? null : Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) / 86_400_000;
}

/** `commitDays` as git prints them, one local date per commit. */
export function daysOf(commitDays: readonly string[], today: string): ProjectCard["days"] {
  const dates = [...new Set(commitDays.map((day) => day.trim()).filter((day) => dayNumberOf(day) !== null))].sort();
  const first = dates[0];
  const todayNumber = dayNumberOf(today);
  if (first === undefined || todayNumber === null) return null;
  return { building: Math.max(1, todayNumber - (dayNumberOf(first) ?? todayNumber) + 1), active: dates.length, since: first };
}

/** Claude Code's folder name for a project folder: every letter that isn't a plain one becomes "-". */
export function sessionFolderNameOf(folder: string): string {
  return folder.replace(/[^a-zA-Z0-9]/g, "-");
}

/** Claude Code sessions started in the project's folder or one of its .claude/worktrees; null when Claude Code has no projects folder at all. */
export function sessionsOf(claudeHome: string, folder: string): number | null {
  const projects = join(claudeHome, "projects");
  let names: string[];
  try {
    names = readdirSync(projects);
  } catch {
    return null;
  }
  const own = sessionFolderNameOf(folder);
  const worktrees = `${own}--claude-worktrees-`;
  let count = 0;
  for (const name of names) {
    if (name !== own && !name.startsWith(worktrees)) continue;
    try {
      count += readdirSync(join(projects, name)).filter((file) => file.endsWith(".jsonl")).length;
    } catch {
      // A file with a folder's name, or one that went away: not a session folder.
    }
  }
  return count;
}

/** The project's CLAUDE.md, only when it's a plain file of a sane size (never a link out of the folder). */
function claudeNotesOf(folder: string): string | null {
  const path = join(folder, "CLAUDE.md");
  const facts = lstatSync(path, { throwIfNoEntry: false });
  if (facts === undefined || !facts.isFile() || facts.size > NOTES_BYTES_AT_MOST) return null;
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function localToday(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type CardOptions = { claudeHome: string; now?: Date; run?: AsyncCommandRunner };

export async function projectCardOf(project: string, folder: string, { claudeHome, now = new Date(), run = asyncCommandRunner }: CardOptions): Promise<ProjectCard> {
  const { plan } = projectPlanOf(project, folder);
  const steps = typeof plan === "string" ? [] : plan.steps.length > 0 ? plan.steps : numberedBoxStepsOf(plan.text);
  const claudeNotes = claudeNotesOf(folder);
  const doneMeans = (typeof plan === "string" ? null : doneMeansIn(plan.text)) ?? (claudeNotes === null ? null : doneMeansIn(claudeNotes));
  // "-- ." keeps the count to this folder even when it sits inside a bigger repo.
  const [newest, commitDays] = await Promise.all([
    run("git", ["log", "-1", "--no-merges", "--format=%cI%x09%s", "--", "."], folder),
    run("git", ["log", "--date=short-local", "--format=%ad", "--", "."], folder),
  ]);
  const [at, ...subject] = (newest ?? "").trim().split("\t");
  return {
    project,
    where: whereLineOf(steps),
    lastBuilt: at === "" || subject.length === 0 ? null : { words: subject.join("\t"), at },
    left: steps.length === 0 ? null : stepsLeftOf(steps),
    steps: steps.length === 0 ? null : { done: steps.filter((step) => step.state === "done").length, total: steps.length },
    days: commitDays === null ? null : daysOf(commitDays.split("\n"), localToday(now)),
    sessions: sessionsOf(claudeHome, folder),
    doneMeans,
  };
}
