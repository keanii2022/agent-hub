// The debrief (step 173). In the last half hour of a 5-hour usage window, on
// usage that would reset anyway, everyone who made a move in it looks back once
// and tidies their own sheet. Claude only suggests words; this file decides what
// they may touch and does the writing: the card's "Getting better at" line and
// the rules being tried out. Everything else on a sheet is locked.

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { entriesOf } from "../../lib/crew/library";
import { CREW_SCHOOL_FOLDER, appendCapped, jsonLinesOf } from "../../lib/hub/capped-log";
import { hubDataFolderOf, hubLogFileOf, type HubLogEntry } from "../../lib/hub/hub-log";
import { hubDatabasePath } from "../../lib/hub/running";
import { setStandingGoal } from "../crew/goals";
import { appendLinesLocked, updateFileLocked, writeFileAtomic } from "../crew/safe-write.mjs";
import { OLDER_RULES_FILE, RULE_LETTERS_AT_MOST, TRYING_HEADING, candidatesIn, rulesIn, saveCandidates, tryingLinesOf, usedLinesIn, usesOf, usesOnShelf, withShelfLock, wordsOf, type Candidate } from "../crew/school";
import { barNowOf } from "../crew/stages";
import { answerOf, askClaude } from "./ask-claude";
import { agentsFolderOf, crewOf } from "./crew";
import { CARD_END, CARD_GOAL_FROM, CARD_START, GETTING_BETTER_LABEL, GROWTH_GOAL_KIND, GROWTH_GOAL_STEPS, LESSONS_END, LESSONS_START, hallSelfOf } from "./crew-card";
import { MOVES_LOG_FILE, movesFolderOf, type MoveEntry } from "./crew-moves";
import { crewFeedbackFileOf, type CrewNote } from "./send-back";
import { chatsFolderOf, claudeHomeFrom } from "./talk-to-house";
import { crewWindowOf, restingNow, weekUsedOf } from "./window-budget";

export const DEBRIEF_FOLDER = "crew-debrief";
export const DEBRIEF_SCRIPT = "crew:debrief";
const LOG_FILE = "debriefs.jsonl";
const SWITCH_FILE = "switch.json";
const RUNNING_FILE = "running.json";
const KEPT_FOLDER = "kept";
const KEPT_COPIES_AT_MOST = 20;

const MINUTE_MS = 60 * 1000;
export const WINDOW_MS = 5 * 60 * MINUTE_MS;
export const LAST_STRETCH_MS = 30 * MINUTE_MS;
/** A run started later than this could finish in the next window and use that one up instead. */
const TOO_LATE_MS = 2 * MINUTE_MS;
/** Two readings of one window's end can differ by seconds. */
const SAME_WINDOW_SECONDS = 10 * 60;
export const WINDOW_FULL_AT = 0.9;
export const WEEK_FULL_AT = 0.8;
/** Sonnet, not the haiku that picks moves: these words steer every later run. */
const MODEL = "sonnet";
const BETTER_LETTERS_AT_MOST = 260;
const SAID_LETTERS_AT_MOST = 700;
const LESSON_LETTERS_SHOWN = 500;
const RUN_TAKES_AT_MOST_MS = 45 * MINUTE_MS;
const SHOWN_AT_MOST = 5;

export type OpenSpots = { better: string | null; trying: Candidate[] };
/** A rule after the debrief; `from` numbers the rules before it (from 1) that it came from. */
export type TidiedRule = Candidate & { from: number[] };
export type Tidied = { said: string; better: string | null; trying: TidiedRule[]; putAway: Candidate[] };
export type DebriefEntry = {
  id: string;
  at: string;
  agent: string;
  windowEndsAt: number;
  said: string;
  outcome: "changed" | "kept" | "thrown-out";
  reason?: string;
  before: OpenSpots;
  after: { better: string | null; trying: TidiedRule[] };
  putAway: Candidate[];
};
type PutBackEntry = { id: string; at: string; putBack: true };

export function debriefFolderOf(dataFolder: string): string {
  return join(dataFolder, DEBRIEF_FOLDER);
}

/** Off until Keani turns it on: it writes to the crew's real sheets. */
export function debriefsOn(folder: string): boolean {
  try {
    return (JSON.parse(readFileSync(join(folder, SWITCH_FILE), "utf8")) as { on?: unknown }).on === true;
  } catch {
    return false;
  }
}

export function switchDebriefs(folder: string, on: boolean): void {
  writeFileAtomic(join(folder, SWITCH_FILE), `${JSON.stringify({ on })}\n`);
}

// ---- the sheet: what's open, what's locked

const BETTER_START = `- **${GETTING_BETTER_LABEL}:**`;

type Span = { from: number; to: number };

function betterSpanOf(sheet: string): Span | null {
  const card = sheet.indexOf(CARD_START);
  const cardEnd = sheet.indexOf(CARD_END, card);
  const line = sheet.indexOf(`\n${BETTER_START}`, card);
  if (card < 0 || cardEnd < 0 || line < 0 || line > cardEnd) return null;
  const from = line + 1 + BETTER_START.length;
  return { from, to: sheet.indexOf("\n", from) };
}

/** From the blank line above "Trying out" to the end of the lessons block, or the empty spot where it would go. */
function tryingSpanOf(sheet: string): Span | null {
  const start = sheet.indexOf(LESSONS_START);
  const end = sheet.indexOf(LESSONS_END, start);
  if (start < 0 || end < 0) return null;
  const heading = sheet.indexOf(`\n\n${TRYING_HEADING}\n`, start);
  if (heading < 0 || heading > end) return { from: end, to: end };
  const from = heading + 1;
  const onlyRules = sheet.slice(from, end).split("\n").every((line) => line === "" || line === TRYING_HEADING || line.startsWith("- "));
  return onlyRules ? { from, to: end } : null;
}

function withSpan(sheet: string, span: Span | null, words: string): string {
  return span === null ? sheet : sheet.slice(0, span.from) + words + sheet.slice(span.to);
}

/** The sheet with both open spots emptied: whatever is left may never change in a debrief. */
export function lockedPartsOf(sheet: string): string {
  const bare = withSpan(sheet, betterSpanOf(sheet), "");
  return withSpan(bare, tryingSpanOf(bare), "");
}

/** The sheet with new words in its two open spots, the rules ordered by `uses` (one count per rule). Throws if anything locked would change. */
export function sheetWithSpots(sheet: string, spots: OpenSpots, uses: readonly number[]): string {
  const better = spots.better === null ? sheet : withSpan(sheet, betterSpanOf(sheet), ` ${spots.better}`);
  const next = withSpan(better, tryingSpanOf(better), tryingLinesOf(spots.trying, uses).map((line) => `${line}\n`).join(""));
  if (lockedPartsOf(next) !== lockedPartsOf(sheet)) throw new Error("It would have changed a locked part of the sheet.");
  return next;
}

export function openSpotsOf(sheet: string, trying: readonly Candidate[]): OpenSpots {
  const span = betterSpanOf(sheet);
  return { better: span === null ? null : sheet.slice(span.from, span.to).trim(), trying: [...trying] };
}

// ---- what Claude is asked, and what counts as an answer

export type Day = { moves: string[]; uses: string[]; notes: string[]; learned: string | null };

function listOf(lines: readonly string[], none: string): string {
  return lines.length === 0 ? none : lines.map((line) => `- ${line}`).join("\n");
}

export function debriefPromptOf(display: string, card: readonly string[], before: OpenSpots, uses: readonly number[], day: Day): string {
  return [
    `You are ${display}, on Keani's crew. A 5-hour stretch of work is ending and this is your debrief: look back at what you picked and what came of it, then tidy your own sheet so it stays short.`,
    `Who you are (locked, only so you sound like yourself):\n${listOf(card, "Nothing written yet.")}`,
    `What you picked, and what came of it:\n${listOf(day.moves, "Nothing.")}`,
    `Rules of yours that changed something on a real job:\n${listOf(day.uses, "None this time.")}`,
    `Notes from Keani in that time:\n${listOf(day.notes, "None.")}`,
    ...(day.learned === null ? [] : [`Your last class:\n${day.learned}`]),
    `The two parts of your sheet you may change:\n\n${GETTING_BETTER_LABEL}: ${before.better ?? "(not on your sheet, leave it out)"}\n\nRules you're trying out:\n${before.trying.map((rule, index) => `${index + 1}. ${rule.rule}${uses[index] > 0 ? " (has helped on a real job: keep it, shorter is fine)" : ""}`).join("\n") || "None."}`,
    [
      "How to tidy:",
      "- Shorten rules that run long or got cut off mid-sentence, merge ones that say the same thing, drop ones that never help. Leave good ones alone.",
      "- Every rule you keep must come from the numbers above. Never add a new rule.",
      "- One plain sentence per rule, under 150 letters. Never lose the number or check that makes it usable. Never lose a limit either: words like \"never\", \"don't\", \"at most\" or \"ask Keani first\" stay in.",
      `- Change "${GETTING_BETTER_LABEL}" only if what happened today shows it should move. One or two short sentences.`,
      "- Changing nothing is a fine answer.",
    ].join("\n"),
    'Answer with only this JSON: {"said": "<2 or 3 short plain sentences to Keani in your own voice: what happened and what you changed>", "gettingBetterAt": "<the line, same words if unchanged>", "tryingOut": [{"from": [<rule numbers it came from>], "rule": "<the rule>"}]}',
    "Say only what's above. Never make up something that happened.",
  ].join("\n\n");
}

/** One clean line, or null when it's empty, too long, or holds something that could break out of its spot on the sheet. */
function plainLineOf(words: unknown, lettersAtMost: number): string | null {
  if (typeof words !== "string") return null;
  const line = words.replace(/\s+/g, " ").trim();
  return line === "" || line.length > lettersAtMost || /<!--|-->|\*\*|\(lesson:/.test(line) ? null : line;
}

export type Read = { tidied: Tidied } | { refused: string; said: string };

/** Claude's answer checked against what the member may do. Anything off refuses the whole rewrite. */
export function tidiedOf(answer: string, before: OpenSpots, uses: readonly number[]): Read {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(answer);
  let reply: { said?: unknown; gettingBetterAt?: unknown; tryingOut?: unknown } | null;
  try {
    reply = JSON.parse(fenced === null ? answer.trim() : fenced[1]) as typeof reply;
  } catch {
    return { refused: "The answer couldn't be read.", said: "" };
  }
  const said = plainLineOf(reply?.said, SAID_LETTERS_AT_MOST) ?? "";
  if (said === "" || !Array.isArray(reply?.tryingOut)) return { refused: "The answer was missing a part.", said };
  const better = reply.gettingBetterAt === undefined || before.better === null ? before.better : plainLineOf(reply.gettingBetterAt, BETTER_LETTERS_AT_MOST);
  if (better === null && before.better !== null) return { refused: `The new "${GETTING_BETTER_LABEL}" line didn't fit its spot.`, said };
  const taken = new Set<number>();
  const trying: TidiedRule[] = [];
  for (const each of reply.tryingOut as { from?: unknown; rule?: unknown }[]) {
    const from = Array.isArray(each?.from) ? (each.from as unknown[]) : [];
    const known = from.every((number) => Number.isInteger(number) && before.trying[(number as number) - 1] !== undefined && !taken.has(number as number));
    if (from.length === 0 || !known || new Set(from).size !== from.length) return { refused: "It added a rule that didn't come from the old ones.", said };
    const rule = plainLineOf(each.rule, RULE_LETTERS_AT_MOST);
    if (rule === null) return { refused: "One of the rules didn't fit its spot.", said };
    const numbers = (from as number[]).toSorted((one, other) => one - other);
    for (const number of numbers) taken.add(number);
    // Uses are counted by lesson name, so a merged rule carries on the name that has helped most.
    const lead = numbers.reduce((best, number) => (uses[number - 1] > uses[best - 1] ? number : best));
    trying.push({ rule, lesson: before.trying[lead - 1].lesson, from: numbers });
  }
  // A rule that has helped on a real job is on its way to proven, so it stays even if Claude left it out.
  before.trying.forEach((rule, index) => {
    if (uses[index] > 0 && !taken.has(index + 1)) {
      taken.add(index + 1);
      trying.push({ ...rule, from: [index + 1] });
    }
  });
  if (trying.length === 0 && before.trying.length > 0) return { refused: "It would have dropped every rule.", said };
  // The sheet breaks ties by newest, so rules keep the order they were learned in.
  trying.sort((one, other) => Math.max(...one.from) - Math.max(...other.from));
  return { tidied: { said, better, trying, putAway: before.trying.filter((_, index) => !taken.has(index + 1)) } };
}

// ---- one member's debrief

export type Places = { dataFolder: string; claudeHome: string };

const shelfOf = (places: Places, agent: string) => join(places.dataFolder, CREW_SCHOOL_FOLDER, agent);
const sheetFileOf = (places: Places, agent: string) => join(agentsFolderOf(places.claudeHome), `${agent}.md`);

const sameRules = (one: readonly Candidate[], other: readonly Candidate[]) => one.length === other.length && one.every((rule, index) => rule.rule === other[index].rule && rule.lesson === other[index].lesson);

function clockOf(at: string): string {
  return new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function movesBetween(dataFolder: string, since: Date, until: Date): MoveEntry[] {
  return jsonLinesOf<MoveEntry>(join(movesFolderOf(dataFolder), MOVES_LOG_FILE), since).filter((entry) => Date.parse(entry.at) <= until.getTime());
}

/** What came of a round or build: the first run of that kind to end in its project after it started. */
function resultWordsOf(move: MoveEntry, runs: readonly HubLogEntry[]): string {
  const [kind, project] = move.move.split(":");
  if (project === undefined) return "";
  const run = runs.find((each) => each.project === project && each.at > move.at && (each.job ?? "").includes(kind === "round" ? "round" : "parallel"));
  if (run === undefined) return ", no result yet";
  return run.outcome === "ok" ? ", finished fine" : `, didn't finish${run.error === undefined ? "" : `: ${run.error.slice(0, 160)}`}`;
}

export function dayOf(dataFolder: string, agent: string, since: Date, until: Date): Day {
  const shelf = join(dataFolder, CREW_SCHOOL_FOLDER, agent);
  const mine = movesBetween(dataFolder, since, until).filter((entry) => entry.agent === agent && entry.kind !== "chose");
  const runs = jsonLinesOf<HubLogEntry>(hubLogFileOf(dataFolder), since).filter((entry) => entry.kind === "run_finished");
  const studied = mine.some((entry) => entry.kind === "ran" && entry.move === "study");
  const log = join(shelf, "learned.md");
  return {
    moves: mine.map((entry) => `${clockOf(entry.at)} ${entry.words}${entry.why ? ` ("${entry.why}")` : ""}${entry.kind === "ran" ? `: ran${resultWordsOf(entry, runs)}` : `: turned down. ${entry.reason ?? ""}`}`.trim()),
    uses: usedLinesIn(shelf)
      .filter((used) => Date.parse(used.at) > since.getTime())
      .map((used) => `${used.lesson || used.rule}${used.project === null ? "" : ` on ${used.project}`}: ${used.how}${used.neededFix ? " (Keani still had to fix it)" : ""}`),
    notes: jsonLinesOf<CrewNote>(crewFeedbackFileOf(dataFolder, agent), since).map((note) => `${note.title === "" ? "" : `On "${note.title}": `}${note.note}`),
    learned: studied && existsSync(log) ? (entriesOf(readFileSync(log, "utf8")).at(-1)?.text.slice(0, LESSON_LETTERS_SHOWN) ?? null) : null,
  };
}

function keepCopies(folder: string, agent: string, id: string, sheet: string, candidates: string): void {
  const kept = join(folder, KEPT_FOLDER, agent);
  writeFileAtomic(join(kept, `${id}.sheet.md`), sheet);
  writeFileAtomic(join(kept, `${id}.candidates.md`), candidates);
  // Ids start with the same name and then the time, so by name is oldest first.
  const old = readdirSync(kept).filter((name) => name.endsWith(".md")).sort().slice(0, -KEPT_COPIES_AT_MOST * 2);
  for (const name of old) unlinkSync(join(kept, name));
}

function setGrowthGoal(shelf: string, better: string | null, now: Date): void {
  if (better !== null) setStandingGoal(shelf, better, GROWTH_GOAL_KIND, GROWTH_GOAL_STEPS, CARD_GOAL_FROM, now);
}

/** Each rule's uses that count at the member's stage, for the order on the sheet. */
function countedUsesOf(places: Places, agent: string, rules: readonly Candidate[]): number[] {
  const used = usesOnShelf(shelfOf(places, agent), rules);
  const bar = barNowOf(join(places.dataFolder, CREW_SCHOOL_FOLDER), agent);
  return rules.map((rule) => usesOf(rule, used, bar));
}

/** Writes the tidied spots. Throws, with nothing written, when the sheet moved since it was read or a locked part would change. */
function writeTidied(places: Places, agent: string, id: string, before: OpenSpots, tidied: Tidied, now: Date): void {
  const shelf = shelfOf(places, agent);
  withShelfLock(shelf, () => {
    if (!sameRules(candidatesIn(shelf), before.trying)) throw new Error("The rules changed while they were thinking.");
    // Counted under the old words: the new ones aren't on the shelf yet. A merged rule carries on its most used one's name.
    const usesBefore = countedUsesOf(places, agent, before.trying);
    const uses = tidied.trying.map((rule) => Math.max(...rule.from.map((number) => usesBefore[number - 1])));
    updateFileLocked(sheetFileOf(places, agent), (sheet: string | null) => {
      if (sheet === null || openSpotsOf(sheet, []).better !== before.better) throw new Error("The sheet changed while they were thinking.");
      const next = sheetWithSpots(sheet, tidied, uses);
      keepCopies(debriefFolderOf(places.dataFolder), agent, id, sheet, readFileSync(join(shelf, "candidates.md"), { encoding: "utf8", flag: "a+" }));
      return next;
    });
    saveCandidates(shelf, tidied.trying);
    const day = now.toLocaleDateString("en-CA");
    // Merged and shortened rules lose their old words too, so those are kept as well.
    const gone = before.trying.filter((rule) => !tidied.trying.some((kept) => kept.rule === rule.rule));
    appendLinesLocked(join(shelf, OLDER_RULES_FILE), gone.map((rule) => `- ${rule.rule} (lesson: ${rule.lesson}; put away ${day})`));
  });
  if (tidied.better !== before.better) setGrowthGoal(shelf, tidied.better, now);
}

/** One member's debrief, start to finish. Null when Claude didn't answer, so it can be tried again. */
export function debriefOne(places: Places, member: { name: string; display: string }, window: { since: Date; endsAt: number }, now: Date, ask: (prompt: string) => string | null): DebriefEntry | null {
  const shelf = shelfOf(places, member.name);
  const sheet = readFileSync(sheetFileOf(places, member.name), "utf8");
  const before = openSpotsOf(sheet, candidatesIn(shelf));
  const used = usesOnShelf(shelf);
  const uses = before.trying.map((rule) => usesOf(rule, used));
  const answer = answerOf(ask(debriefPromptOf(member.display, hallSelfOf(sheet).card.filter((line) => !line.startsWith(BETTER_START.slice(2))), before, uses, dayOf(places.dataFolder, member.name, window.since, now))));
  if (answer === null) return null;
  const at = now.toISOString();
  const id = `${member.name}-${at.replace(/[:.]/g, "-")}`;
  const unchanged = { better: before.better, trying: before.trying.map((rule, index) => ({ ...rule, from: [index + 1] })) };
  const entry: DebriefEntry = { id, at, agent: member.name, windowEndsAt: window.endsAt, said: "", outcome: "thrown-out", before, after: unchanged, putAway: [] };
  const read = tidiedOf(answer, before, uses);
  if ("refused" in read) return { ...entry, said: read.said, reason: read.refused };
  const { tidied } = read;
  if (tidied.better === before.better && sameRules(tidied.trying, before.trying)) return { ...entry, said: tidied.said, outcome: "kept" };
  try {
    writeTidied(places, member.name, id, before, tidied, now);
  } catch (problem) {
    return { ...entry, said: tidied.said, reason: problem instanceof Error ? problem.message : String(problem) };
  }
  return { ...entry, said: tidied.said, outcome: "changed", after: { better: tidied.better, trying: tidied.trying }, putAway: tidied.putAway };
}

// ---- who's due, and running them

function linesIn(folder: string): (DebriefEntry | PutBackEntry)[] {
  return jsonLinesOf<DebriefEntry | PutBackEntry>(join(folder, LOG_FILE), new Date(0));
}

function entriesIn(folder: string): DebriefEntry[] {
  return linesIn(folder).filter((line): line is DebriefEntry => !("putBack" in line));
}

export type Usage = { used: number; resetsAt: number | null; week: number; resting: boolean };

export function usageOf(chatsFolder: string, now: Date): Usage {
  const window = crewWindowOf(chatsFolder, now);
  return { used: window.used, resetsAt: window.resetsAt, week: weekUsedOf(chatsFolder, now), resting: restingNow(hubDataFolderOf(chatsFolder), now) !== null };
}

/** Whether there's leftover usage to debrief on right now. */
export function hasRoom(usage: Usage): boolean {
  return !usage.resting && usage.used < WINDOW_FULL_AT && usage.week < WEEK_FULL_AT;
}

export function inLastStretch(usage: Usage, now: Date): boolean {
  if (usage.resetsAt === null) return false;
  const left = usage.resetsAt * 1000 - now.getTime();
  return left <= LAST_STRETCH_MS && left > TOO_LATE_MS;
}

/** Everyone who made a move in the window ending at `endsAt` and hasn't had its debrief. */
export function dueIn(places: Places, crew: readonly string[], endsAt: number, now: Date): string[] {
  const since = new Date(endsAt * 1000 - WINDOW_MS);
  const moved = new Set(movesBetween(places.dataFolder, since, now).filter((entry) => entry.kind === "ran").map((entry) => entry.agent));
  const done = new Set(entriesIn(debriefFolderOf(places.dataFolder)).filter((entry) => Math.abs(entry.windowEndsAt - endsAt) < SAME_WINDOW_SECONDS).map((entry) => entry.agent));
  return crew.filter((agent) => moved.has(agent) && !done.has(agent) && existsSync(shelfOf(places, agent)) && existsSync(sheetFileOf(places, agent)));
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function alreadyRunning(folder: string, now: Date): boolean {
  try {
    const running = JSON.parse(readFileSync(join(folder, RUNNING_FILE), "utf8")) as { pid: number; at: string };
    return running.pid !== process.pid && now.getTime() - Date.parse(running.at) < RUN_TAKES_AT_MOST_MS && pidAlive(running.pid);
  } catch {
    return false;
  }
}

/** Whether the crew clock should start the debriefs on this tick. */
export function debriefsDue(places: Places, crew: readonly string[], usage: Usage, now: Date): boolean {
  const folder = debriefFolderOf(places.dataFolder);
  return debriefsOn(folder) && inLastStretch(usage, now) && hasRoom(usage) && usage.resetsAt !== null && !alreadyRunning(folder, now) && dueIn(places, crew, usage.resetsAt, now).length > 0;
}

export type RunDoors = { now: () => Date; usage: () => Usage; ask: (prompt: string) => string | null };

/**
 * One debrief after another. Usage is read again before each, since every run
 * reports it: a stale first reading costs one small run at most.
 * `only` is Keani asking for one member now, whatever the time or their moves,
 * and with the crew's switch off: that switch is for the runs nobody asked for.
 */
export function runDebriefs(places: Places, crew: readonly { name: string; display: string }[], doors: RunDoors, only?: string): DebriefEntry[] {
  const folder = debriefFolderOf(places.dataFolder);
  const done: DebriefEntry[] = [];
  if ((only === undefined && !debriefsOn(folder)) || alreadyRunning(folder, doors.now())) return done;
  const first = doors.usage();
  const endsAt = first.resetsAt ?? (only === undefined ? null : Math.round((doors.now().getTime() + WINDOW_MS) / 1000));
  if (endsAt === null) return done;
  mkdirSync(folder, { recursive: true });
  writeFileAtomic(join(folder, RUNNING_FILE), JSON.stringify({ pid: process.pid, at: doors.now().toISOString() }));
  try {
    const names = only === undefined ? dueIn(places, crew.map((member) => member.name), endsAt, doors.now()) : [only];
    for (const member of crew.filter((each) => names.includes(each.name))) {
      const now = doors.now();
      const usage = doors.usage();
      if (!hasRoom(usage) || (only === undefined && !inLastStretch(usage, now))) break;
      const since = new Date(only === undefined ? endsAt * 1000 - WINDOW_MS : now.getTime() - WINDOW_MS);
      const entry = debriefOne(places, member, { since, endsAt }, now, doors.ask);
      // No answer most likely means a limit was hit, and the next person would hit it too.
      if (entry === null) break;
      appendCapped(join(folder, LOG_FILE), entry);
      done.push(entry);
    }
  } finally {
    unlinkSync(join(folder, RUNNING_FILE));
  }
  return done;
}

// ---- reading them on the phone, and putting one back

export type RuleChange = { was: string[]; now: string | null };
export type DebriefView = { id: string; at: string; said: string; outcome: DebriefEntry["outcome"]; reason: string | null; better: { was: string; now: string } | null; rules: RuleChange[]; putBackAt: string | null; canPutBack: boolean };
export type DebriefsNow = { on: boolean; members: Record<string, DebriefView[]> };

function changesOf(entry: DebriefEntry): Pick<DebriefView, "better" | "rules"> {
  const { before, after } = entry;
  const tidied = after.trying
    .map((rule) => ({ was: rule.from.map((number) => before.trying[number - 1]?.rule ?? ""), now: rule.rule }))
    .filter((change) => change.was.length > 1 || change.was[0] !== change.now);
  return {
    better: before.better === null || after.better === null || before.better === after.better ? null : { was: before.better, now: after.better },
    rules: [...tidied, ...entry.putAway.map((rule) => ({ was: [rule.rule], now: null }))],
  };
}

/** Each member's newest debriefs, newest first. Only the latest change still standing can be put back. */
export function debriefsNowOf(dataFolder: string): DebriefsNow {
  const folder = debriefFolderOf(dataFolder);
  const putBack = new Map(linesIn(folder).flatMap((line) => ("putBack" in line ? [[line.id, line.at] as const] : [])));
  const members: Record<string, DebriefView[]> = {};
  for (const entry of entriesIn(folder).reverse()) {
    const views = (members[entry.agent] ??= []);
    const standing = entry.outcome === "changed" && !putBack.has(entry.id);
    views.push({ id: entry.id, at: entry.at, said: entry.said, outcome: entry.outcome, reason: entry.reason ?? null, ...changesOf(entry), putBackAt: putBack.get(entry.id) ?? null, canPutBack: standing && !views.some((view) => view.canPutBack) });
  }
  for (const agent of Object.keys(members)) members[agent] = members[agent].slice(0, SHOWN_AT_MOST);
  return { on: debriefsOn(folder), members };
}

/** The rules with a debrief's changes undone. Anything a class added or proved since then stays as it is. */
export function rulesPutBack(entry: Pick<DebriefEntry, "before" | "after" | "putAway">, current: readonly Candidate[], proven: readonly Candidate[]): Candidate[] {
  const has = (rules: readonly Candidate[], rule: Candidate) => rules.some((each) => wordsOf(each.rule) === wordsOf(rule.rule));
  const left = entry.after.trying.filter((rule) => has(current, rule));
  const back = new Set(left.flatMap((rule) => rule.from));
  const restored = entry.before.trying.filter((rule, index) => (back.has(index + 1) || has(entry.putAway, rule)) && !has(proven, rule));
  const since = current.filter((rule) => !has(entry.after.trying, rule) && !has(restored, rule));
  return [...restored, ...since];
}

export type PutBackAnswer = { done: true; words: string } | { done: false; reason: string };

export function putDebriefBack(places: Places, id: unknown, now: Date): PutBackAnswer {
  const folder = debriefFolderOf(places.dataFolder);
  const entry = entriesIn(folder).find((each) => each.id === id);
  if (entry === undefined) return { done: false, reason: "That debrief isn't on record any more." };
  if (debriefsNowOf(places.dataFolder).members[entry.agent]?.find((view) => view.id === id)?.canPutBack !== true) return { done: false, reason: "Only their latest change can be put back." };
  const shelf = shelfOf(places, entry.agent);
  let better: string | null = null;
  try {
    withShelfLock(shelf, () => {
      const trying = rulesPutBack(entry, candidatesIn(shelf), rulesIn(shelf));
      updateFileLocked(sheetFileOf(places, entry.agent), (sheet: string | null) => {
        if (sheet === null) throw new Error("Their sheet is gone.");
        // A line someone changed since then is theirs to keep.
        if (openSpotsOf(sheet, []).better === entry.after.better && entry.after.better !== entry.before.better) better = entry.before.better;
        return sheetWithSpots(sheet, { better, trying }, countedUsesOf(places, entry.agent, trying));
      });
      saveCandidates(shelf, trying);
    });
  } catch (problem) {
    return { done: false, reason: problem instanceof Error ? problem.message : String(problem) };
  }
  setGrowthGoal(shelf, better, now);
  appendCapped(join(folder, LOG_FILE), { id: entry.id, at: now.toISOString(), putBack: true } satisfies PutBackEntry);
  return { done: true, words: "Put back the way it was." };
}

function main(args: readonly string[]): void {
  const chatsFolder = chatsFolderOf(hubDatabasePath());
  const places: Places = { dataFolder: hubDataFolderOf(chatsFolder), claudeHome: claudeHomeFrom() };
  const folder = debriefFolderOf(places.dataFolder);
  const [what = "run"] = args;
  if (what === "on" || what === "off") {
    switchDebriefs(folder, what === "on");
    return console.log(what === "on" ? "Debriefs are on. The next ones run in the last half hour of a 5-hour window." : "Debriefs are off.");
  }
  if (what !== "now" && !debriefsOn(folder)) return console.log("Debriefs are off. Turn them on with: npm run crew:debrief -- on");
  const crew = crewOf(places.claudeHome);
  const only = what === "now" ? args[args.indexOf("--member") + 1] : undefined;
  if (what === "now" && !crew.some((member) => member.name === only)) {
    console.error("Say who: npm run crew:debrief -- now --member sora");
    process.exitCode = 1;
    return;
  }
  const done = runDebriefs(places, crew, { now: () => new Date(), usage: () => usageOf(chatsFolder, new Date()), ask: (prompt) => askClaude(prompt, MODEL, chatsFolder) }, only);
  console.log(`${new Date().toISOString()} Debriefs: ${done.map((entry) => `${entry.agent} ${entry.outcome}`).join(", ") || "none ran"}.`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
