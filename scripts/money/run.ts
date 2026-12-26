// `npm run money:run`: one money crew run (step 79). Picks the lane that waited
// longest with a crew to-do and has that to-do's crew member move it forward
// with `claude -p`. The crew member only reads the web: the runner hands it the
// crew's rules, the lane and the lane's drafts, and writes back what it returns,
// only into that lane's drafts folder, its lane file and the crew's shelf. So a run can't touch any
// other file, run anything, buy, post or send. launchd starts it on a schedule
// (scripts/money/agent.ts); by hand, --any-power skips the charger check.
// With no lane to-do, the run is school (step 95): one crew member learns
// something for the team into the crew's library (lib/crew/library.ts, step
// 113), and every run ends by trimming the library under its cap.

import { spawnSync } from "node:child_process";
import { CREW_MISSION } from "../../config/crew-mission";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LANE_STATUSES, MONEY_CREW, lanesIn, markMoved, moneyFolderFrom, pickLane, recentMoves, type Lane, type MoneyMember, type Move, type ToDo } from "../../lib/money/lanes";
import { SHELF_PATH, libraryPathOf, shelfFolderOf, type Trash } from "../../lib/money/shelf";
import { libraryCapFrom, trimLibrary } from "../../lib/crew/library";
import { SCHOOL_FOLDER } from "../crew/school";
import { resultLineOf } from "../hub/ask-claude";
import { noteLoginOf } from "../hub/claude-login";
import { folderGateSettingsOf } from "../hub/folder-gate-settings";
import { ASK_KINDS, withLinesUnder } from "./desk.mjs";

const HUB_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const RUN_TIMEOUT_MS = 10 * 60 * 1000;
/** Each run stays small: the crew shares the owner's 5-hour limit. */
export const RUN_BUDGET_USD = "0.60";
const LOCK_STALE_MS = 30 * 60 * 1000;
const MOVED_LETTERS_AT_MOST = 200;
const FILES_PER_RUN_AT_MOST = 5;
const FILE_LETTERS_AT_MOST = 40_000;
const DRAFT_LETTERS_SHOWN_AT_MOST = 24_000;
const DRAFT_NAME = /^[a-z0-9][a-z0-9._-]{0,60}\.(md|txt|csv|svg)$/;
const LEARNED_LISTED_AT_MOST = 40;
const DIRECTION_LETTERS_AT_MOST = 4_000;
export const SCHOOL_LANE = "shelf";

export const MEMBER_JOBS: Record<MoneyMember, string> = {
  maya: "Maya, the researcher. You dig on the web and bring a source link for every claim.",
  neo: "Neo, who outlines and drafts books and guides in plain, clear words.",
  mars: "Mars, who drafts books, guides and the words that sell them, warm and honest.",
  sora: "Sora, the designer. You make covers and designs as written specs or simple SVG files.",
  hexx: "Hexx, the builder. You write store pages and listings, as drafts only.",
  jig: "Jig, the skeptic. You test the numbers and say plainly what doesn't add up.",
  benjamin: "Benjamin, who keeps the books: the lane's real sales and costs, nothing guessed.",
};

// Web research only. Everything else is refused, files included: the runner
// writes what the crew returns. ("manual" with no prompt tool simply denies
// anything not listed.)
export const RUN_ALLOWED_TOOLS = ["WebSearch", "WebFetch"];
export const RUN_DISALLOWED_TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep", "NotebookEdit", "Task", "Agent"];

function readOr(path: string, fallback: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return fallback;
  }
}

/** The lane's drafts, newest first, as much as fits. */
export function draftsShownOf(folder: string, lane: string): string {
  const drafts = join(folder, "drafts", lane);
  if (!existsSync(drafts)) return "(no drafts yet)";
  const names = readdirSync(drafts)
    .filter((name) => DRAFT_NAME.test(name))
    .sort((a, b) => statSync(join(drafts, b)).mtimeMs - statSync(join(drafts, a)).mtimeMs);
  if (names.length === 0) return "(no drafts yet)";
  let room = DRAFT_LETTERS_SHOWN_AT_MOST;
  const shown: string[] = [];
  for (const name of names) {
    const words = readOr(join(drafts, name), "");
    if (words.length > room) {
      shown.push(`--- ${name} (too long to show here) ---`);
      continue;
    }
    room -= words.length;
    shown.push(`--- ${name} ---\n${words}`);
  }
  return shown.join("\n\n");
}

export function runPromptOf(folder: string, lane: Lane, toDo: ToDo): string {
  return [
    CREW_MISSION,
    "",
    "The crew's rules (CLAUDE.md):",
    readOr(join(folder, "CLAUDE.md"), "(missing)"),
    "",
    `The lane file, lanes/${lane.file}.md:`,
    readOr(join(folder, "lanes", `${lane.file}.md`), "(missing)"),
    "",
    `The lane's drafts (drafts/${lane.file}/):`,
    draftsShownOf(folder, lane.file),
    "",
    `Your to-do: ${toDo.text}`,
    "",
    "Do just this one to-do, then stop. You can't open files: everything you need is above, and the web is yours to search.",
    "Hand your work back in your reply; the runner saves it. Use these, each on its own line:",
    "FILE: <name>.md   then the file's whole text, then a line END FILE   (saved in the lane's drafts folder; same name replaces it; .md .txt .csv or .svg; at most 5)",
    `TODO: <who>: <what>   for each next step this uncovers (who: ${[...MONEY_CREW, "keani"].join(", ")})`,
    `STATUS: <${LANE_STATUSES.join("|")}>   only if the lane moved stage`,
    "NUMBERS: sales=<dollars> costs=<dollars> source=<link or receipt>   only Benjamin, only with a real source",
    `ASK: <kind>|<title>|<why, one line>|<draft file name or blank>   only if Keani must do something: kind is one of ${ASK_KINDS.join(", ")}`,
    SHELF_LINE,
    "MOVED: <one short line, in plain words, for Keani: what you did and what it means>   (always, last)",
  ].join("\n");
}

const SHELF_LINE =
  "SHELF: <research/<topic>/<name> | learned/<topic>.md | made/<name>>   then the file's whole text, then a line END FILE   (saved on your shelf in the crew library; .md .txt .csv .svg or .py; at most 5)";

/** The money crew's summaries in the library by name, newest first, so a school run doesn't learn the same thing twice. */
function learnedNamesIn(library: string): string[] {
  return MONEY_CREW.flatMap((member) => {
    const summaries = join(library, member, "summaries");
    if (!existsSync(summaries)) return [];
    return readdirSync(summaries)
      .filter((name) => !name.startsWith("."))
      .map((name) => ({ name, at: statSync(join(summaries, name)).mtimeMs }));
  })
    .sort((a, b) => b.at - a.at)
    .map((summary) => summary.name)
    .slice(0, LEARNED_LISTED_AT_MOST);
}

/** Whose turn it is at school: the crew takes turns, one school run each. */
export function schoolMemberOf(folder: string): MoneyMember {
  const schoolRuns = recentMoves(folder, Number.MAX_SAFE_INTEGER).filter((move) => move.lane === SCHOOL_LANE).length;
  return MONEY_CREW[schoolRuns % MONEY_CREW.length];
}

export function schoolPromptOf(folder: string, library: string = SCHOOL_FOLDER): string {
  const learned = learnedNamesIn(library);
  return [
    CREW_MISSION,
    "",
    "The crew's rules (CLAUDE.md):",
    readOr(join(folder, "CLAUDE.md"), "(missing)"),
    "",
    "Where Keani wants the crew's learning to go (shelf/direction.md):",
    readOr(join(shelfFolderOf(folder), "direction.md"), "(nothing yet: your pick)").slice(0, DIRECTION_LETTERS_AT_MOST),
    "",
    "The lanes right now:",
    ...lanesIn(folder).map((lane) => `- ${lane.name} (${lane.status})`),
    "",
    "Already learned (the crew library's summaries):",
    learned.length === 0 ? "(nothing yet)" : learned.join(", "),
    "",
    "No lane has a to-do for the crew, so this run is school. Pick one thing worth learning that helps the team earn: art, writing, cold calling, or your own pick. Follow Keani's direction first, and don't repeat what's already learned unless you go deeper.",
    "Save the sources you read to research/<topic>/, write a short summary of what you learned to learned/<topic>.md (same topic word, so the raw research can be dropped later), and put any work you make (a design, a book draft, a Blender scene as a Blender Python script) in made/.",
    "You can't open files: everything you need is above, and the web is yours to search. Keep it small.",
    "Hand your work back in your reply; the runner saves it. Use these, each on its own line:",
    SHELF_LINE,
    `ASK: <kind>|<title>|<why, one line>|   only if Keani must do something: kind is one of ${ASK_KINDS.join(", ")}`,
    "MOVED: <one short line, in plain words, for Keani: what you learned or made>   (always, last)",
  ].join("\n");
}

export function runArgsOf(member: MoneyMember, prompt: string, folder?: string): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    "sonnet",
    "--max-budget-usd",
    RUN_BUDGET_USD,
    "--strict-mcp-config",
    "--setting-sources",
    "project",
    "--no-session-persistence",
    "--permission-mode",
    "manual",
    ...(folder === undefined ? [] : ["--settings", folderGateSettingsOf(HUB_FOLDER, [folder])]),
    "--append-system-prompt",
    `You are ${MEMBER_JOBS[member]} You're one of a small crew building honest side income for the owner, Keani. Keep the run small. You never make an account or type a password: when a sign-up is needed, prep it and leave an account ASK so Keani does the last click.`,
    "--allowedTools",
    ...RUN_ALLOWED_TOOLS,
    "--disallowedTools",
    ...RUN_DISALLOWED_TOOLS,
    "--",
    prompt,
  ];
}

export type RunAsk = { kind: string; title: string; what: string; draft: string | null };
export type RunFile = { name: string; text: string };
export type RunNumbers = { sales: number; costs: number; source: string };
export type RunReport = { moved: string | null; asks: RunAsk[]; files: RunFile[]; shelf: RunFile[]; toDos: { who: string; what: string }[]; status: string | null; numbers: RunNumbers | null };

const bare = (line: string) => line.trim().replace(/^[*_`]+|[*_`]+$/g, "").trim();

export function runReportOf(said: string): RunReport {
  const report: RunReport = { moved: null, asks: [], files: [], shelf: [], toDos: [], status: null, numbers: null };
  const lines = said.split("\n");
  for (let at = 0; at < lines.length; at += 1) {
    const line = bare(lines[at]);
    const file = /^(FILE|SHELF):\s*(\S+)$/.exec(line);
    if (file !== null) {
      const body: string[] = [];
      at += 1;
      while (at < lines.length && bare(lines[at]) !== "END FILE") body.push(lines[at++]);
      const name = file[2].toLowerCase();
      const [fits, saved] = file[1] === "FILE" ? [DRAFT_NAME, report.files] : [SHELF_PATH, report.shelf];
      if (fits.test(name) && saved.length < FILES_PER_RUN_AT_MOST) saved.push({ name, text: `${body.join("\n").slice(0, FILE_LETTERS_AT_MOST).trim()}\n` });
      continue;
    }
    const moved = /^MOVED:\s*(.+)$/.exec(line);
    if (moved !== null) report.moved = moved[1].trim().slice(0, MOVED_LETTERS_AT_MOST);
    const toDo = /^TODO:\s*([a-z]+)\s*:\s*(.+)$/i.exec(line);
    if (toDo !== null && [...MONEY_CREW, "keani"].includes(toDo[1].toLowerCase())) report.toDos.push({ who: toDo[1].toLowerCase(), what: toDo[2].trim().slice(0, 300) });
    const status = /^STATUS:\s*([a-z]+)$/i.exec(line);
    if (status !== null && (LANE_STATUSES as readonly string[]).includes(status[1].toLowerCase())) report.status = status[1].toLowerCase();
    const numbers = /^NUMBERS:\s*sales=\$?([\d.,]+)\s+costs=\$?([\d.,]+)\s+source=(.+)$/i.exec(line);
    if (numbers !== null) report.numbers = { sales: Number(numbers[1].replace(/,/g, "")), costs: Number(numbers[2].replace(/,/g, "")), source: numbers[3].trim().slice(0, 300) };
    const ask = /^ASK:\s*(.+)$/.exec(line);
    if (ask === null) continue;
    const [kind, title, what, draft] = ask[1].split("|").map((part) => part.trim());
    if (!ASK_KINDS.includes(kind) || !title) continue;
    report.asks.push({ kind, title: title.slice(0, 120), what: (what ?? "").slice(0, 400), draft: draft && DRAFT_NAME.test(draft.toLowerCase()) ? draft.toLowerCase() : null });
  }
  return report;
}

/** The lane's text after a run: the to-do ticked, new to-dos, a new stage, and Benjamin's sourced numbers. */
export function laneAfterRun(text: string, toDo: ToDo, report: RunReport, at: string): string {
  let lane = markMoved(text, toDo.text, at);
  if (report.toDos.length > 0) lane = withLinesUnder(lane, "To do", report.toDos.map(({ who, what }) => `- [ ] ${who}: ${what}`));
  if (report.status !== null) lane = lane.replace(/^Status:.*$/m, `Status: ${report.status}`);
  if (report.numbers !== null && toDo.who === "benjamin" && Number.isFinite(report.numbers.sales) && Number.isFinite(report.numbers.costs)) {
    const { sales, costs, source } = report.numbers;
    lane = lane.replace(/^Sales:.*$/m, `Sales: ${sales}`).replace(/^Costs:.*$/m, `Costs: ${costs}`);
    lane = withLinesUnder(lane, "Money log", [`- ${at.slice(0, 10)}: sales ${sales}, costs ${costs} (${source})`]);
  }
  return lane;
}

export type ClaudeRun = (folder: string, args: readonly string[]) => { ok: boolean; said: string; costUsd: number | null };

export const claudeRun: ClaudeRun = (folder, args) => {
  const ran = spawnSync("claude", args, { cwd: folder, encoding: "utf8", timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  noteLoginOf(join(HUB_FOLDER, "data"), resultLineOf(ran.stdout ?? ""));
  try {
    const printed = JSON.parse(ran.stdout ?? "") as { result?: unknown; is_error?: unknown; total_cost_usd?: unknown };
    return {
      ok: ran.status === 0 && printed.is_error !== true,
      said: typeof printed.result === "string" ? printed.result : "",
      costUsd: typeof printed.total_cost_usd === "number" ? printed.total_cost_usd : null,
    };
  } catch {
    return { ok: false, said: `${ran.stderr ?? ""}`.trim().slice(0, 300), costUsd: null };
  }
};

export type PowerCheck = () => boolean;

export const onCharger: PowerCheck = () => /AC Power/.test(spawnSync("pmset", ["-g", "batt"], { encoding: "utf8" }).stdout ?? "");

export type RunDoors = { folder: string; claude: ClaudeRun; powered: PowerCheck; now: () => Date; anyPower?: boolean; library?: string; libraryCapBytes?: number; trash?: Trash };
export type RunOutcome = { ran: boolean; said: string; move?: Move };

function takeLock(folder: string, now: Date): boolean {
  const lock = join(folder, ".run.lock");
  if (existsSync(lock) && now.getTime() - statSync(lock).mtimeMs < LOCK_STALE_MS) return false;
  writeFileSync(lock, `${process.pid}\n`);
  return true;
}

function saveAsks(folder: string, asks: readonly RunAsk[], lane: string, from: string, at: string): void {
  mkdirSync(join(folder, "asks"), { recursive: true });
  for (const ask of asks) {
    const id = `${at.slice(0, 10)}-${randomUUID().slice(0, 8)}`;
    const draft = ask.draft === null || lane === SCHOOL_LANE ? null : `drafts/${lane}/${ask.draft}`;
    writeFileSync(join(folder, "asks", `${id}.json`), `${JSON.stringify({ id, lane, from, status: "waiting", madeAt: at, ...ask, draft }, null, 2)}\n`);
  }
}

/** Saves the member's shelf files in their part of the crew library; a school run that saved something also gets a log entry. */
function saveInLibrary(library: string, who: MoneyMember, files: readonly RunFile[], logged: { at: string; moved: string } | null): void {
  for (const file of files) {
    const path = join(library, libraryPathOf(who, file.name));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.text);
  }
  if (logged === null || files.length === 0) return;
  const topic = files.find((file) => file.name.startsWith("learned/"))?.name.slice("learned/".length).replace(/\.md$/, "") ?? "money crew school";
  const saved = files.map((file) => libraryPathOf(who, file.name).slice(who.length + 1)).join(", ");
  appendFileSync(join(library, who, "learned.md"), `\n## ${logged.at.slice(0, 10)} ${topic}\n${logged.moved}\n\nSaved: ${saved}\n`);
}

function laneRun(folder: string, library: string, claude: ClaudeRun, now: () => Date, { lane, toDo }: { lane: Lane; toDo: ToDo & { who: MoneyMember } }): RunOutcome {
  const ran = claude(folder, runArgsOf(toDo.who, runPromptOf(folder, lane, toDo), folder));
  const report = runReportOf(ran.said);
  const at = now().toISOString();
  const finished = ran.ok && report.moved !== null;
  const moved = finished ? (report.moved as string) : `${toDo.who} couldn't finish "${toDo.text}" this time.`;
  if (finished) {
    const drafts = join(folder, "drafts", lane.file);
    mkdirSync(drafts, { recursive: true });
    for (const file of report.files) writeFileSync(join(drafts, file.name), file.text);
    saveInLibrary(library, toDo.who, report.shelf, null);
    const lanePath = join(folder, "lanes", `${lane.file}.md`);
    writeFileSync(lanePath, laneAfterRun(readFileSync(lanePath, "utf8"), toDo, report, at));
    saveAsks(folder, report.asks, lane.file, toDo.who, at);
  }
  const move: Move = { at, lane: lane.file, laneName: lane.name, who: toDo.who, toDo: toDo.text, moved, ok: finished, costUsd: ran.costUsd };
  appendFileSync(join(folder, "moves.jsonl"), `${JSON.stringify(move)}\n`);
  return { ran: true, said: moved, move };
}

function schoolRun(folder: string, library: string, claude: ClaudeRun, now: () => Date): RunOutcome {
  const who = schoolMemberOf(folder);
  const ran = claude(folder, runArgsOf(who, schoolPromptOf(folder, library), folder));
  const report = runReportOf(ran.said);
  const at = now().toISOString();
  const finished = ran.ok && report.moved !== null;
  const moved = finished ? (report.moved as string) : `${who} couldn't finish a school run this time.`;
  if (finished) {
    saveInLibrary(library, who, report.shelf, { at, moved });
    saveAsks(folder, report.asks, SCHOOL_LANE, who, at);
  }
  const move: Move = { at, lane: SCHOOL_LANE, laneName: "Shelf", who, toDo: "school", moved, ok: finished, costUsd: ran.costUsd };
  appendFileSync(join(folder, "moves.jsonl"), `${JSON.stringify(move)}\n`);
  return { ran: true, said: moved, move };
}

export function runOnce({ folder, claude, powered, now, anyPower = false, library = SCHOOL_FOLDER, libraryCapBytes = libraryCapFrom(), trash }: RunDoors): RunOutcome {
  if (!existsSync(join(folder, "lanes"))) return { ran: false, said: `No money crew at ${folder}. Run npm run money:setup first.` };
  if (!anyPower && !powered()) return { ran: false, said: "The Mac is on battery, so the crew sits this one out." };
  if (!takeLock(folder, now())) return { ran: false, said: "Another run is still going." };
  try {
    const picked = pickLane(lanesIn(folder));
    const outcome = picked === null ? schoolRun(folder, library, claude, now) : laneRun(folder, library, claude, now, picked);
    trimLibrary(library, libraryCapBytes, trash);
    return outcome;
  } finally {
    rmSync(join(folder, ".run.lock"), { force: true });
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outcome = runOnce({ folder: moneyFolderFrom(), claude: claudeRun, powered: onCharger, now: () => new Date(), anyPower: process.argv.includes("--any-power") });
  console.log(`${new Date().toISOString()} ${outcome.said}`);
}
