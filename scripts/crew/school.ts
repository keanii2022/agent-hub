// Crew school: one crew member per run studies something that makes them
// better at their own job, and makes something from it, on their own time.
// It never touches a project. Each member keeps their own shelf in the crew's
// library (lib/crew/library.ts), data/crew-school/<member>/. The folder gate
// and the unattended permission tool let them write only there, with no ask.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CREW_MISSION } from "../../config/crew-mission";
import { hubDatabasePath } from "../../lib/hub";
import { entriesOf, trimLibrary } from "../../lib/crew/library";
import { folderGateSettingsOf } from "../hub/folder-gate-settings";
import { mirrorToNotion } from "./notion-mirror";
import { PERMISSION_PROMPT_TOOL, chatsFolderOf, mcpConfigFor } from "../hub/talk-to-house";

const HUB_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SCHOOL_FOLDER = join(HUB_FOLDER, "data", "crew-school");
const AGENTS_FOLDER = join(homedir(), ".claude", "agents");
const RUN_TIMEOUT_MS = 25 * 60 * 1000;
const SCHOOL_BUDGET_USD = "1.50";
/** Only the end of the log goes in the prompt: it grows forever, the prompt can't. */
const LOG_TAIL_LETTERS = 4000;
/** Past this the oldest entries move to learned-older.md, so the log stays readable. */
const LOG_LETTERS_AT_MOST = 60_000;
const CREATIONS_LISTED_AT_MOST = 30;
const RENDER_TIMEOUT_MS = 5 * 60 * 1000;
export const HELPS_LINE = "Helps the operation:";
/** Rules a member carries into every job; past this a new rule replaces an old one. */
export const RULES_AT_MOST = 10;
export const LESSONS_START = "<!-- lessons:start -->";
export const LESSONS_END = "<!-- lessons:end -->";

export type CrewMember = { name: string; role: string; job: string };

/** The crew, from the agent files: everyone with a `crew:` line. */
export function crewMembersIn(agentsFolder: string = AGENTS_FOLDER): CrewMember[] {
  if (!existsSync(agentsFolder)) return [];
  return readdirSync(agentsFolder)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .flatMap((file) => {
      const text = readFileSync(join(agentsFolder, file), "utf8");
      if (!/^crew:/m.test(text)) return [];
      const role = /^role:\s*"?([^"\n]+)"?/m.exec(text)?.[1]?.trim() ?? "Crew";
      const job = /^description:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? role;
      return [{ name: basename(file, ".md"), role, job }];
    });
}

type SchoolState = { runs: number; last: Record<string, string> };

export function stateOf(schoolFolder: string): SchoolState {
  try {
    return JSON.parse(readFileSync(join(schoolFolder, "school.json"), "utf8")) as SchoolState;
  } catch {
    return { runs: 0, last: {} };
  }
}

/** Whose turn: the member who went to school longest ago (never first, file order breaking ties). */
export function nextMemberOf(members: readonly CrewMember[], state: SchoolState): CrewMember | undefined {
  const at = (member: CrewMember) => (state.last[member.name] === undefined ? -Infinity : Date.parse(state.last[member.name]));
  return [...members].sort((one, other) => at(one) - at(other))[0];
}

function creationsOf(folder: string): string[] {
  const creations = join(folder, "creations");
  if (!existsSync(creations)) return [];
  return readdirSync(creations, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(creations, name)).isFile())
    .slice(-CREATIONS_LISTED_AT_MOST);
}

export function schoolPromptOf(member: CrewMember, folder: string, now: Date): string {
  const log = existsSync(join(folder, "learned.md")) ? readFileSync(join(folder, "learned.md"), "utf8") : "";
  const creations = creationsOf(folder);
  const rules = rulesIn(folder);
  const goals = goalsIn(folder);
  const liveGoals = goals.flatMap((goal, index) => (goal.done < goal.steps ? [`${index + 1}. ${goal.goal} (${goal.kind}, ${goal.done} of ${goal.steps} done)`] : []));
  return [
    CREW_MISSION,
    "",
    `This run is school for ${member.name} (${member.role}): ${member.job}`,
    `It's ${now.toISOString().slice(0, 10)}. Your own shelf is ${folder}. It's yours alone, never tied to a project; nobody else writes there.`,
    "",
    "The end of your learning log (learned.md):",
    log === "" ? "(empty: this is your first class)" : log.slice(-LOG_TAIL_LETTERS),
    "",
    "What you've made so far (creations/):",
    creations.length === 0 ? "(nothing yet)" : creations.join(", "),
    "",
    "Your goals (goals.json, the hub moves them; don't edit it yourself):",
    liveGoals.length === 0 ? "(none live)" : liveGoals.join("\n"),
    "",
    "This is your training: get better at your role so you help the team more. You decide what to study: art, language arts, cold calling, design, numbers, whatever makes you better at your job. Don't repeat what the log already covers unless you go deeper.",
    liveGoals.length === 0 ? "" : "When it fits, pick today's topic so it moves one of your goals forward.",
    "Do three things, small:",
    "1. Study from real sources on the web. Save what you read worth keeping to research/<topic>/, and a short summary in your own words to summaries/<topic>.md (same topic word: raw research is dropped once its summary exists).",
    `2. Add an entry at the end of learned.md: a \`## ${now.toISOString().slice(0, 10)} <topic>\` heading, what you learned in plain words, a \`Sources:\` list of the links you actually read, and one line \`${HELPS_LINE} <how this makes the team's work better>\`.`,
    "3. Make one thing that proves you learned it, in creations/<topic>/: a short story or paper (.md), a design or drawing of a real-world object (.svg), or a Blender scene as a .py script that ends by rendering a still to the path in os.environ[\"RENDER_PNG\"] (the hub renders it to a .png next to the script). Pick what fits your role.",
    "Everything must be real: real sources you read, real work you made. No placeholders, no mock content. If you couldn't learn or make anything, write nothing at all and say so.",
    "Write only inside your shelf. No accounts, no money, nothing public, no projects.",
    "",
    "Your rules (you follow these on every real job):",
    rules.length === 0 ? "(none yet)" : rules.map((rule, index) => `${index + 1}. ${rule}`).join("\n"),
    "",
    "Turn today's lesson into one rule you'll follow on real jobs: a short plain-words order, like `Label every review note must-fix, nit, consider or FYI.` Write it as one line in your reply: `Rule: <the rule>`. Don't edit rules.md yourself; the hub saves it.",
    rules.length >= RULES_AT_MOST
      ? `You already have ${RULES_AT_MOST} rules, so also add one line \`Replaces: <number>\` naming the rule the new one replaces (the least useful one). Without it the oldest is dropped.`
      : "",
    liveGoals.length === 0 ? "" : "Add one line `Goal: <number>` if this session was real progress on that goal, or `Goal: none` if it wasn't. Be honest: it moves the goal on Keani's whiteboard.",
    "End your reply with one line: `LEARNED: <one short line for Keani, plain words>`, or `LEARNED: nothing` when you made nothing.",
  ].join("\n");
}

/**
 * The words that start a school run. Claude Code asks before any write under a
 * folder whose name ends in a dot (this Mac's home folder), even after the
 * folder gate's hook allows it, and with no prompt tool nobody answers, so the
 * notes were never saved. The hub's permission tool, unattended, runs the same
 * folder check and lets writes inside the member's shelf through; anything
 * else is refused, never waited on.
 */
export function schoolArgsOf(member: CrewMember, prompt: string, folder: string, chatsFolder: string, runId: string = randomUUID()): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    "sonnet",
    "--max-budget-usd",
    SCHOOL_BUDGET_USD,
    "--strict-mcp-config",
    "--setting-sources",
    "project",
    "--no-session-persistence",
    "--permission-mode",
    "manual",
    "--settings",
    folderGateSettingsOf(HUB_FOLDER, [folder]),
    "--mcp-config",
    mcpConfigFor({ chatsFolder, project: "crew-school", runId, agent: member.name, unattended: true, folders: { write: [folder], read: [] } }),
    "--permission-prompt-tool",
    PERMISSION_PROMPT_TOOL,
    "--append-system-prompt",
    `You are ${member.name}, the crew's ${member.role}. This is your own study time.`,
    "--allowedTools",
    "Read",
    "Write",
    "Edit",
    "Glob",
    "Grep",
    "WebSearch",
    "WebFetch",
    "--disallowedTools",
    "Bash",
    "Agent",
    "--",
    prompt,
  ];
}

/** Moves the oldest entries of a log that grew too long into learned-older.md, so nothing learned is lost. */
export function trimmedLog(folder: string): void {
  const path = join(folder, "learned.md");
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf8");
  if (text.length <= LOG_LETTERS_AT_MOST) return;
  const cut = text.indexOf("\n## ", text.length - LOG_LETTERS_AT_MOST / 2);
  if (cut < 0) return;
  const older = join(folder, "learned-older.md");
  writeFileSync(older, (existsSync(older) ? readFileSync(older, "utf8") : "") + text.slice(0, cut + 1));
  writeFileSync(path, text.slice(cut + 1));
}

export function learnedLineOf(said: string): string | null {
  const match = /LEARNED:\s*(.+)$/m.exec(said);
  return match === null ? null : match[1].trim().slice(0, 200);
}

/** Every file on a member's shelf with its size and time, to tell what a run changed. */
export function shelfSnapshotOf(folder: string): Map<string, string> {
  const snapshot = new Map<string, string>();
  if (!existsSync(folder)) return snapshot;
  for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    const stats = statSync(join(folder, name));
    if (stats.isFile()) snapshot.set(name, `${stats.size}:${stats.mtimeMs}`);
  }
  return snapshot;
}

/** The member's rules, one `- ` line each in rules.md: the source the job file's lessons block is drawn from. */
export function rulesIn(folder: string): string[] {
  const path = join(folder, "rules.md");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim())
    .filter((rule) => rule !== "");
}

export type NewRule = { rule: string; replaces: number | null };

export function newRuleOf(said: string): NewRule | null {
  const rule = /^Rule:\s*(.+)$/m.exec(said)?.[1]?.trim().replace(/^`|`$/g, "").slice(0, 200);
  if (rule === undefined || rule === "") return null;
  const replaces = /^Replaces:\s*(\d+)/m.exec(said)?.[1];
  return { rule, replaces: replaces === undefined ? null : Number(replaces) };
}

/** Adds a rule, keeping at most RULES_AT_MOST: the one the member named goes, or else the oldest. */
export function rulesWith(rules: readonly string[], added: NewRule): string[] {
  if (rules.some((rule) => rule.toLowerCase() === added.rule.toLowerCase())) return [...rules];
  if (rules.length < RULES_AT_MOST) return [...rules, added.rule];
  const kept = rules.slice(0, RULES_AT_MOST);
  const replaced = added.replaces;
  if (replaced !== null && replaced >= 1 && replaced <= kept.length) {
    return kept.map((rule, at) => (at === replaced - 1 ? added.rule : rule));
  }
  return [...kept.slice(1), added.rule];
}

export function lessonsBlockOf(rules: readonly string[]): string {
  return [
    LESSONS_START,
    "## What I've learned",
    "",
    "Follow these on every job. When one changes what you do, log it in used.jsonl.",
    "",
    ...rules.slice(0, RULES_AT_MOST).map((rule) => `- ${rule}`),
    LESSONS_END,
  ].join("\n");
}

/**
 * The job file with its lessons block redrawn. Only the text between the
 * markers changes; a file without them gets the block right under its title,
 * so it's the first thing the member reads.
 */
export function jobFileWithLessons(jobFile: string, rules: readonly string[]): string {
  const block = lessonsBlockOf(rules);
  const start = jobFile.indexOf(LESSONS_START);
  const end = jobFile.indexOf(LESSONS_END, start);
  if (start >= 0 && end >= 0) return jobFile.slice(0, start) + block + jobFile.slice(end + LESSONS_END.length);
  const bodyStart = /^---\n[\s\S]*?\n---\n/.exec(jobFile)?.[0].length ?? 0;
  const title = /^# .*$/m.exec(jobFile.slice(bodyStart));
  if (title === null) return `${jobFile.slice(0, bodyStart)}${block}\n\n${jobFile.slice(bodyStart)}`;
  const afterTitle = bodyStart + title.index + title[0].length;
  return `${jobFile.slice(0, afterTitle)}\n\n${block}${jobFile.slice(afterTitle)}`;
}

/** Saves the rules to rules.md and redraws the lessons block in the member's job file, if it has one. */
export function saveRules(folder: string, jobFilePath: string, rules: readonly string[]): void {
  writeFileSync(join(folder, "rules.md"), `${rules.map((rule) => `- ${rule}`).join("\n")}\n`);
  if (existsSync(jobFilePath)) writeFileSync(jobFilePath, jobFileWithLessons(readFileSync(jobFilePath, "utf8"), rules));
}

/** One goal on the member's whiteboard, as kept in goals.json. */
export type Goal = { goal: string; kind: string; steps: number; done: number; updated: string };

export function goalsIn(folder: string): Goal[] {
  try {
    const list: unknown = JSON.parse(readFileSync(join(folder, "goals.json"), "utf8"));
    return Array.isArray(list) ? list.filter((item): item is Goal => typeof item?.goal === "string" && Number.isFinite(item?.steps) && Number.isFinite(item?.done)) : [];
  } catch {
    return [];
  }
}

/** The goal number from a `Goal: <n>` line, or null for `Goal: none` or no line. */
export function goalPickOf(said: string): number | null {
  const pick = /^Goal:\s*`?(\d+)/m.exec(said)?.[1];
  return pick === undefined ? null : Number(pick);
}

/** Goal `pick` (1-based) moves one step, never past its steps; an unknown or finished goal leaves the list as it was. */
export function goalsBumped(goals: readonly Goal[], pick: number, today: string): Goal[] {
  const at = pick - 1;
  if (at < 0 || at >= goals.length || goals[at].done >= goals[at].steps) return [...goals];
  return goals.map((goal, index) => (index === at ? { ...goal, done: Math.min(goal.steps, goal.done + 1), updated: today } : goal));
}

/** A goal only moves when the run added a real log entry, whatever the member claims. */
export function goalsAfterRun(goals: readonly Goal[], said: string, logBefore: string, logAfter: string, today: string): Goal[] {
  const pick = goalPickOf(said);
  if (pick === null || entriesOf(logAfter).length <= entriesOf(logBefore).length) return [...goals];
  return goalsBumped(goals, pick, today);
}

export type SchoolResult = { logged: boolean; helps: boolean; created: string[] };

/** What a run left on the shelf: a new log entry (with its "Helps the operation:" line or not) and new or changed creations. */
export function schoolResultOf(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, log: string): SchoolResult {
  const changed = [...after.keys()].filter((name) => before.get(name) !== after.get(name));
  const logged = changed.includes("learned.md");
  const newest = entriesOf(log).at(-1);
  return {
    logged,
    helps: logged && newest !== undefined && newest.text.includes(HELPS_LINE),
    created: changed.filter((name) => name.startsWith("creations/") && !name.endsWith(".png")),
  };
}

export function schoolWordsOf(name: string, result: SchoolResult, learned: string | null, failure: string): string {
  if (!result.logged && result.created.length === 0) return `crew school: ${name} made nothing this time, so nothing was saved (${failure}).`;
  const missing = [
    ...(result.logged ? [] : ["no log entry"]),
    ...(result.logged && !result.helps ? [`no "${HELPS_LINE}" line`] : []),
    ...(result.created.length === 0 ? ["no creation"] : []),
  ];
  return `crew school: ${name} ${learned === null || learned === "nothing" ? "studied" : `learned ${learned}`}${result.created.length > 0 ? `, made ${result.created.join(", ")}` : ""}${missing.length > 0 ? ` (missing: ${missing.join(", ")})` : ""}`;
}

/**
 * Renders each new Blender script to a .png beside it. The script is the
 * agent's own code, so Blender runs sandboxed: no network, and writes only
 * inside the script's folder and the system temp folders.
 */
function renderBlender(folder: string, scripts: readonly string[]): void {
  if (spawnSync("which", ["blender"]).status !== 0) return;
  for (const script of scripts.filter((name) => name.endsWith(".py"))) {
    const path = join(folder, script);
    const quote = (word: string) => JSON.stringify(word);
    const profile = `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath ${quote(dirname(path))}) (subpath "/private/var/folders") (literal "/dev/null"))`;
    spawnSync("sandbox-exec", ["-p", profile, "blender", "-b", "--factory-startup", "-noaudio", "-P", path], {
      cwd: dirname(path),
      env: { ...process.env, RENDER_PNG: path.replace(/\.py$/, ".png") },
      stdio: "ignore",
      timeout: RENDER_TIMEOUT_MS,
    });
  }
}

function main(): void {
  const members = crewMembersIn();
  mkdirSync(SCHOOL_FOLDER, { recursive: true });
  const state = stateOf(SCHOOL_FOLDER);
  const member = nextMemberOf(members, state);
  if (member === undefined) {
    console.log("crew school: no crew members found.");
    return;
  }
  const now = new Date();
  const folder = join(SCHOOL_FOLDER, member.name);
  mkdirSync(folder, { recursive: true });
  const before = shelfSnapshotOf(folder);
  const logPath = join(folder, "learned.md");
  const logBefore = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  // The turn is taken before the run, so a run that fails doesn't keep the same member stuck at school.
  writeFileSync(join(SCHOOL_FOLDER, "school.json"), JSON.stringify({ runs: state.runs + 1, last: { ...state.last, [member.name]: now.toISOString() } }, null, 2));
  const ran = spawnSync("claude", schoolArgsOf(member, schoolPromptOf(member, folder, now), folder, chatsFolderOf(hubDatabasePath())), { cwd: folder, encoding: "utf8", timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  let said = "";
  try {
    said = (JSON.parse(ran.stdout ?? "") as { result?: string }).result ?? "";
  } catch {
    said = ran.stdout ?? "";
  }
  const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  const result = schoolResultOf(before, shelfSnapshotOf(folder), log);
  const goals = goalsIn(folder);
  const movedGoals = goalsAfterRun(goals, said, logBefore, log, now.toISOString().slice(0, 10));
  if (movedGoals.some((goal, index) => goal !== goals[index])) writeFileSync(join(folder, "goals.json"), `${JSON.stringify(movedGoals, null, 2)}\n`);
  renderBlender(folder, result.created);
  const newRule = result.logged ? newRuleOf(said) : null;
  if (newRule !== null) saveRules(folder, join(AGENTS_FOLDER, `${member.name}.md`), rulesWith(rulesIn(folder), newRule));
  trimmedLog(folder);
  trimLibrary(SCHOOL_FOLDER);
  const words = schoolWordsOf(member.name, result, learnedLineOf(said), ran.error?.message ?? `exit ${ran.status}`);
  const mirrored = result.logged || result.created.length > 0 ? ` ${mirrorToNotion(dirname(SCHOOL_FOLDER), SCHOOL_FOLDER, member.name, folder)}.` : "";
  console.log(`${words}${mirrored}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
