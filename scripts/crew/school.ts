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
import { crewFeedbackIn } from "../hub/send-back";
import { addCrewNote, notebookBlockOf } from "../hub/crew-notebook";
import { addStageGoals, crewFileOf, drillOf, goalsAfterRun, goalsIn, goalsWithProof, jobsWithUsedLinesOf, lastEndedWindowOf, newGoalsOf, passingExamsOf, standingProofOf, tiersIn, updateTiers } from "./goals";
import { ensureCalendar, localDayOf, tierIn } from "./role-check";
import { logHubEvent } from "../hub/hub-events";
import { resultLineOf } from "../hub/ask-claude";
import { noteLoginOf } from "../hub/claude-login";
import { mirrorToNotion } from "./notion-mirror";
import { FIRST_STAGE, barNowOf, barOf, isHeld, promote, promotionOf, stageHistoryIn, stageNamed, stageOf, startSchool, type Bar, type Stage, type StageNow } from "./stages";
import { changedNothing, fixNotesIn, jobKeyOf, neededFixOf } from "./after-task.mjs";
import { updateFileLocked, withFileLock, writeFileAtomic } from "./safe-write.mjs";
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
/** Rules a member carries into every job; past this the least-used one drops back to candidates. */
export const RULES_AT_MOST = 5;
/** What school asks for, and the longest rule that is kept. */
const RULE_LETTERS_ASKED = 160;
export const RULE_LETTERS_AT_MOST = 240;
/** Separate real uses in used.jsonl before a candidate becomes a rule (Pre-K's bar; later bands ask more, see stages.ts). */
export const USES_TO_EARN = 2;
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

/** True when the member moved up and has no goal set for the stage yet (`movedUp`: their newest stage line is a promotion). */
export function needsStageGoals(stage: StageNow, goals: readonly { stage?: string }[], movedUp: boolean): boolean {
  return movedUp && !goals.some((goal) => goal.stage === stage.name);
}

/** Today's school tries for one member (local day): `ok` once a run left a log entry or a creation. */
export type SchoolTry = { day: string; count: number; ok: boolean };
type SchoolState = { runs: number; last: Record<string, string>; tries?: Record<string, SchoolTry> };

/** A run that made nothing (a usage limit, a crash) gets one more go the same day, so nobody loses their daily slot to a hiccup. */
export const SCHOOL_TRIES_A_DAY = 2;

/** The local day, as the crew clock counts days. */
export function schoolDayOf(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Members still owed today's slot: no go yet today, or one that made nothing and has a try left. */
export function owedTodayOf(members: readonly CrewMember[], state: SchoolState, now: Date): CrewMember[] {
  const today = schoolDayOf(now);
  return members.filter((member) => {
    const tried = state.tries?.[member.name];
    if (tried?.day === today) return !tried.ok && tried.count < SCHOOL_TRIES_A_DAY;
    const last = state.last[member.name];
    return last === undefined || schoolDayOf(new Date(last)) !== today;
  });
}

/** The state with one more try started for `member` today. */
export function withTryStarted(state: SchoolState, member: string, now: Date): SchoolState {
  const today = schoolDayOf(now);
  const before = state.tries?.[member];
  const count = before?.day === today ? before.count + 1 : 1;
  return { runs: state.runs + 1, last: { ...state.last, [member]: now.toISOString() }, tries: { ...state.tries, [member]: { day: today, count, ok: before?.day === today && before.ok } } };
}

export function stateOf(schoolFolder: string): SchoolState {
  try {
    return JSON.parse(readFileSync(join(schoolFolder, "school.json"), "utf8")) as SchoolState;
  } catch {
    return { runs: 0, last: {} };
  }
}

/** Whose turn: among those still owed today's slot (when `now` is given), the member who went to school longest ago (never first, file order breaking ties). */
export function nextMemberOf(members: readonly CrewMember[], state: SchoolState, now?: Date): CrewMember | undefined {
  const at = (member: CrewMember) => (state.last[member.name] === undefined ? -Infinity : Date.parse(state.last[member.name]));
  const owed = now === undefined ? [] : owedTodayOf(members, state, now);
  return [...(owed.length > 0 ? owed : members)].sort((one, other) => at(one) - at(other))[0];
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
  const candidates = candidatesIn(folder);
  const feedback = crewFeedbackIn(folder);
  const jobLessons = jobLessonsIn(folder);
  const goals = goalsIn(folder);
  const liveGoals = goals.flatMap((goal, index) => (goal.done < goal.steps ? [`${index + 1}. ${goal.goal} (${goal.kind}, ${goal.done} of ${goal.steps} done${goal.stuck === true ? ", stuck: needs a new plan" : ""})`] : []));
  const schoolFolder = dirname(folder);
  const extraHelp = tierIn(schoolFolder, member.name) === 2 ? drillOf(schoolFolder, member.name, tiersIn(schoolFolder)[member.name]?.because ?? []) : [];
  const stage = stageOf(schoolFolder, member.name);
  const askNewGoals = stage !== null && needsStageGoals(stage, goals, stageHistoryIn(schoolFolder, member.name).at(-1)?.kind === "promoted");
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
    ...(stage === null ? [] : [`Your school stage: ${stage.name} (${stage.band}), since ${stage.since.slice(0, 10)}.`, ""]),
    ...(extraHelp.length === 0 ? [] : ["You're on extra help (tier 2) this stretch. Make today's study and creation one of these short drills:", extraHelp.map((line) => `- ${line}`).join("\n"), ""]),
    ...(askNewGoals
      ? [
          `You just moved up to ${stage?.name}. Set up to three new goals for this stage, each a line \`New goal: <goal, plain words> | <steps, a number>\`. Each should stretch you past what your last stage asked, and every step needs proof you can link.`,
          "",
        ]
      : []),
    "This is your training: get better at your role so you help the team more. You decide what to study: art, language arts, cold calling, design, numbers, whatever makes you better at your job. Don't repeat what the log already covers unless you go deeper.",
    liveGoals.length === 0 ? "" : "When it fits, pick today's topic so it moves one of your goals forward.",
    "Do three things, small:",
    "1. Study from real sources on the web. Save what you read worth keeping to research/<topic>/, and a short summary in your own words to summaries/<topic>.md (same topic word: raw research is dropped once its summary exists).",
    `2. Add an entry at the end of learned.md: a \`## ${now.toISOString().slice(0, 10)} <topic>\` heading, then a line \`Title: <4 words max>\` naming the lesson in plain words (it's what the whiteboard shows), what you learned in plain words, a \`Sources:\` list of the links you actually read, and one line \`${HELPS_LINE} <how this makes the team's work better>\`.`,
    "3. Make one thing that proves you learned it, in creations/<topic>/: a short story or paper (.md), a design or drawing of a real-world object (.svg), or a Blender scene as a .py script that ends by rendering a still to the path in os.environ[\"RENDER_PNG\"] (the hub renders it to a .png next to the script). Pick what fits your role.",
    "Everything must be real: real sources you read, real work you made. No placeholders, no mock content. If you couldn't learn or make anything, write nothing at all and say so.",
    "Write only inside your shelf. No accounts, no money, nothing public, no projects.",
    "",
    "Your rules, proven on real work (you follow these on every real job):",
    rules.length === 0 ? "(none yet)" : rules.map((rule, index) => `${index + 1}. ${rule.rule}`).join("\n"),
    "",
    ...(feedback.length === 0
      ? []
      : [
          "Keani's latest notes on your work (feedback.jsonl: EDIT, HOLD and notes from the phone and the hall). These come first: when a note isn't covered by one of your rules yet, today's lesson starts from it, and today's rule is what you'll do differently because of it:",
          feedback.map((line) => `- ${line}`).join("\n"),
          "",
        ]),
    ...(jobLessons.length === 0
      ? []
      : ["What your last real jobs taught you (jobs.jsonl, your own LESSON lines):", jobLessons.map((line) => `- ${line}`).join("\n"), ""]),
    ...notebookBlockOf(dirname(dirname(folder)), { words: `${member.role} ${member.job}`, notBy: member.name, asker: `school: ${member.name}` }),
    "Rules waiting to be proven (candidates.md):",
    candidates.length === 0 ? "(none yet)" : candidates.map((candidate) => `- ${candidate.rule} (lesson: ${candidate.lesson})`).join("\n"),
    "",
    `Turn today's lesson into one rule you'd follow on real jobs: a short plain-words order, ${RULE_LETTERS_ASKED} letters at most, like \`Label every review note must-fix, nit, consider or FYI.\` Write it as one line in your reply: \`Rule: <the rule>\`. It waits in candidates.md under today's topic and becomes a real rule after it helps on ${USES_TO_EARN} real jobs of different kinds (or on different projects) with no fix from Keani, each logged in used.jsonl with that topic as "lesson". Don't edit rules.md or candidates.md yourself; the hub saves them.`,
    liveGoals.length === 0 ? "" : "Add one line `Goal: <number>` if this session was real progress on that goal, or `Goal: none` if it wasn't. Be honest: it moves the goal on Keani's whiteboard only when today left proof, like a new creation.",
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

/** A rule-in-waiting from a school run, tied to the lesson it came from so used.jsonl lines can be matched to it. */
export type Candidate = { lesson: string; rule: string };
/** A rule the member proved on real work; `promoted` is the day it was earned (empty for a line from before rules were earned). */
export type Rule = Candidate & { promoted: string };
/**
 * One line of used.jsonl: a lesson (or rule) that changed what the member did on a real job.
 * `jobType`/`project` say which job (lines from before job types read as "general");
 * `neededFix` when Keani sent that job back or it was itself a rework.
 */
export type UsedLine = { at: string; lesson: string; rule: string; jobType?: string; project?: string | null; neededFix?: boolean };
/** The whole used.jsonl line: also what it changed, and on which project with what result (step 133, both optional). */
export type UsedRecord = UsedLine & { how: string; project: string | null; result: string | null; jobType: string; neededFix: boolean };

const RULE_LINE = /^- (.+?) \(lesson: (.*); promoted (\d{4}-\d{2}-\d{2})\)$/;
const CANDIDATE_LINE = /^- (.+?) \(lesson: (.*)\)$/;
const OLDER_LINE = /^- (.+?) \(lesson: (.*); put away \d{4}-\d{2}-\d{2}\)$/;
/** Where a debrief keeps the old words of rules it reworded, merged or dropped. */
export const OLDER_RULES_FILE = "candidates-older.md";
/** Fewer opening words than this ("Before handing over a step") could start many rules. */
export const OPENING_WORDS_AT_LEAST = 6;

function bulletsIn(path: string): string[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("- ") && line.slice(2).trim() !== "")
    .map((line) => line.trimEnd());
}

/** The member's earned rules, one `- ` line each in rules.md: the source the job file's lessons block is drawn from. */
export function rulesIn(folder: string): Rule[] {
  return bulletsIn(join(folder, "rules.md")).map((line) => {
    const match = RULE_LINE.exec(line);
    if (match !== null) return { rule: match[1], lesson: match[2], promoted: match[3] };
    const rule = line.slice(2).trim();
    return { rule, lesson: rule, promoted: "" };
  });
}

export function candidatesIn(folder: string): Candidate[] {
  return bulletsIn(join(folder, "candidates.md")).map((line) => {
    const match = CANDIDATE_LINE.exec(line);
    if (match !== null) return { rule: match[1], lesson: match[2] };
    const rule = line.slice(2).trim();
    return { rule, lesson: rule };
  });
}

/** The words rules had before a debrief changed them, each under its lesson. */
export function olderWordingsIn(folder: string): Candidate[] {
  return bulletsIn(join(folder, OLDER_RULES_FILE)).flatMap((line) => {
    const match = OLDER_LINE.exec(line);
    return match === null ? [] : [{ rule: match[1], lesson: match[2] }];
  });
}

/** used.jsonl without the lines that say nothing changed, each line's `neededFix` also true when a fix note on its project landed within a day after it. */
export function usedLinesIn(folder: string): UsedRecord[] {
  const path = join(folder, "used.jsonl");
  if (!existsSync(path)) return [];
  const notes = fixNotesIn(folder);
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const used = JSON.parse(line) as Record<string, unknown>;
        if (typeof used.at !== "string" || changedNothing(used.how)) return [];
        const text = (key: string) => (typeof used[key] === "string" ? (used[key] as string).trim() : "");
        const project = text("project") || null;
        const neededFix = used.neededFix === true || neededFixOf(used.at, project, notes);
        return [{ at: used.at, lesson: text("lesson"), rule: text("rule"), how: text("how"), project, result: text("result") || null, jobType: text("jobType") || "general", neededFix }];
      } catch {
        return [];
      }
    });
}

/** The `Rule:` line from what the member said at school. One that runs long ends at its last whole thought, never mid-word. */
export function newRuleOf(said: string): string | null {
  const rule = /^Rule:\s*(.+)$/m.exec(said)?.[1]?.trim().replace(/^`|`$/g, "");
  if (rule === undefined || rule === "") return null;
  if (rule.length <= RULE_LETTERS_AT_MOST) return rule;
  const kept = rule.slice(0, RULE_LETTERS_AT_MOST);
  const end = [/^.*[.!?](?=\s)/, /^.*(?=[,;:]\s)/, /^.*(?=\s)/].map((stop) => stop.exec(kept)?.[0] ?? "").find((part) => part.length >= RULE_LETTERS_AT_MOST / 3) ?? kept;
  return /[.!?]$/.test(end) ? end : `${end}.`;
}

/** Members write lesson names freely ("Recurring charges" for "recurring-charges"), so names are compared by their words only. */
export function wordsOf(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * The one rule a loosely written name points at, or null: the name ends in the
 * rule's lesson in [brackets], or it's the opening words of the rule as it
 * reads now or read before a debrief. Two rules that fit means no rule.
 */
function ruleMeantBy(name: string, rules: readonly Candidate[], older: readonly Candidate[]): Candidate | null {
  const bracketed = wordsOf(/\[([^\]]+)\]\s*$/.exec(name)?.[1] ?? "");
  const opening = wordsOf(name.replace(/\[[^\]]+\]\s*$/, ""));
  const longEnough = opening.split(" ").length >= OPENING_WORDS_AT_LEAST;
  const opens = (rule: string) => opening !== "" && (wordsOf(rule) === opening || (longEnough && wordsOf(rule).startsWith(`${opening} `)));
  const onlyOne = (fits: readonly Candidate[]) => (new Set(fits.map((rule) => wordsOf(rule.rule))).size === 1 ? fits[0] : null);
  const named = bracketed === "" ? [] : rules.filter((rule) => wordsOf(rule.lesson) === bracketed);
  if (named.length > 0) return onlyOne(named);
  return onlyOne(rules.filter((rule) => opens(rule.rule) || older.some((old) => wordsOf(old.lesson) === wordsOf(rule.lesson) && opens(old.rule))));
}

/** The used lines, each loosely named one also carrying the full words of the rule it means, so it counts for that rule. */
export function usesMatched<Line extends UsedLine>(used: readonly Line[], rules: readonly Candidate[], older: readonly Candidate[] = []): Line[] {
  const exact = new Set(rules.flatMap((rule) => [wordsOf(rule.lesson), wordsOf(rule.rule)]).filter((name) => name !== ""));
  return used.map((line) => {
    if (exact.has(wordsOf(line.lesson)) || exact.has(wordsOf(line.rule))) return line;
    const meant = ruleMeantBy(line.lesson, rules, older);
    return meant === null ? line : { ...line, rule: meant.rule };
  });
}

/** The member's used lines matched to their proven rules and the ones being tried. */
export function usesOnShelf(folder: string, trying: readonly Candidate[] = candidatesIn(folder)): UsedRecord[] {
  return usesMatched(usedLinesIn(folder), [...rulesIn(folder), ...trying], olderWordingsIn(folder));
}

/** Uses of a rule: used.jsonl lines naming its lesson or its rule (only ones needing no fix, unless the bar lets fixes count), one per distinct time so a doubled line counts once. */
function countedUsesOf(rule: Candidate, used: readonly UsedLine[], fixCounts: boolean): UsedLine[] {
  const names = new Set([wordsOf(rule.lesson), wordsOf(rule.rule)].filter((name) => name !== ""));
  const byTime = new Map<string, UsedLine>();
  for (const line of used) if ((fixCounts || line.neededFix !== true) && (names.has(wordsOf(line.lesson)) || names.has(wordsOf(line.rule)))) byTime.set(line.at, line);
  return [...byTime.values()];
}

export function usesOf(rule: Candidate, used: readonly UsedLine[], bar: Bar = barOf(FIRST_STAGE)): number {
  return countedUsesOf(rule, used, bar.fixCounts).length;
}

/** How many different jobs (kind of work + project) the rule's counted uses came from. */
export function jobTypesOf(rule: Candidate, used: readonly UsedLine[], bar: Bar = barOf(FIRST_STAGE)): number {
  return new Set(countedUsesOf(rule, used, bar.fixCounts).map((line) => jobKeyOf(line.jobType ?? "general", line.project ?? null))).size;
}

/** The mastery rule for the member's band: enough uses, on enough different jobs, with or without Keani's fixes as the bar says. */
export function hasIt(rule: Candidate, used: readonly UsedLine[], bar: Bar = barOf(FIRST_STAGE)): boolean {
  return usesOf(rule, used, bar) >= bar.uses && jobTypesOf(rule, used, bar) >= bar.jobTypes;
}

function sameRule(one: Candidate, other: Candidate): boolean {
  return wordsOf(one.rule) === wordsOf(other.rule);
}

export function candidatesWith(candidates: readonly Candidate[], added: Candidate): Candidate[] {
  return candidates.some((candidate) => sameRule(candidate, added)) ? [...candidates] : [...candidates, added];
}

/**
 * Promotes every candidate that has it (see hasIt). With RULES_AT_MOST
 * rules already, the least-used rule (oldest on a tie) drops back to
 * candidates, but only for a candidate used more than it: on a tie they would
 * swap places on every run.
 */
export function rulesEarned(rules: readonly Rule[], candidates: readonly Candidate[], allUsed: readonly UsedLine[], today: string, bar: Bar = barOf(FIRST_STAGE)): { rules: Rule[]; candidates: Candidate[] } {
  let kept = [...rules];
  let waiting = [...candidates];
  const used = bar.fixCounts ? allUsed : allUsed.filter((line) => line.neededFix !== true);
  const earned = candidates.filter((candidate) => hasIt(candidate, used, bar)).sort((one, other) => usesOf(other, used) - usesOf(one, used));
  for (const candidate of earned) {
    if (kept.some((rule) => sameRule(rule, candidate))) {
      waiting = waiting.filter((other) => !sameRule(other, candidate));
      continue;
    }
    if (kept.length >= RULES_AT_MOST) {
      const leastUsed = kept.reduce((least, rule) => (usesOf(rule, used) < usesOf(least, used) ? rule : least));
      if (usesOf(candidate, used) <= usesOf(leastUsed, used)) continue;
      kept = kept.filter((rule) => rule !== leastUsed);
      waiting = [...waiting, { lesson: leastUsed.lesson, rule: leastUsed.rule }];
    }
    kept = [...kept, { ...candidate, promoted: today }];
    waiting = waiting.filter((other) => !sameRule(other, candidate));
  }
  return { rules: kept, candidates: waiting };
}

/** How many rules-in-waiting the job file shows, so a member can name the one it used. */
export const TRYING_SHOWN_AT_MOST = 20;

export const TRYING_HEADING = "Trying out (lesson in brackets):";

/**
 * The heading and the rules being tried, as the job file shows them: most uses
 * first, then newest; nothing at all with none. `trying` is oldest first, as
 * candidates.md keeps it, and `uses` has each one's count at the same place.
 */
export function tryingLinesOf(trying: readonly Candidate[], uses: readonly number[]): string[] {
  if (trying.length === 0) return [];
  const usesAt = (index: number) => uses[index] ?? 0;
  const shown = trying
    .map((candidate, index) => ({ candidate, index }))
    .sort((one, other) => usesAt(other.index) - usesAt(one.index) || other.index - one.index)
    .slice(0, TRYING_SHOWN_AT_MOST);
  return ["", TRYING_HEADING, ...shown.map(({ candidate }) => `- ${candidate.rule} [${candidate.lesson}]`)];
}

export function lessonsBlockOf(rules: readonly Candidate[], trying: readonly Candidate[] = [], uses: readonly number[] = []): string {
  return [
    LESSONS_START,
    "## What I've learned",
    "",
    "Rules you've proven on real work. Follow them on every job. A rule you're trying out becomes a proven one after it helps on two real jobs: when one changes what you do, end your reply with `USED: <its lesson> | <what it changed>`.",
    "",
    ...(rules.length === 0 ? ["None yet. Your first rule comes after a lesson helps on two real jobs."] : rules.slice(0, RULES_AT_MOST).map((rule) => `- ${rule.rule}`)),
    ...tryingLinesOf(trying, uses),
    LESSONS_END,
  ].join("\n");
}

/**
 * The job file with its lessons block redrawn. Only the text between the
 * markers changes; a file without them gets the block right under its title,
 * so it's the first thing the member reads.
 */
export function jobFileWithLessons(jobFile: string, rules: readonly Candidate[], trying: readonly Candidate[] = [], uses: readonly number[] = []): string {
  const block = lessonsBlockOf(rules, trying, uses);
  const start = jobFile.indexOf(LESSONS_START);
  const end = jobFile.indexOf(LESSONS_END, start);
  if (start >= 0 && end >= 0) return jobFile.slice(0, start) + block + jobFile.slice(end + LESSONS_END.length);
  const bodyStart = /^---\n[\s\S]*?\n---\n/.exec(jobFile)?.[0].length ?? 0;
  const title = /^# .*$/m.exec(jobFile.slice(bodyStart));
  if (title === null) return `${jobFile.slice(0, bodyStart)}${block}\n\n${jobFile.slice(bodyStart)}`;
  const afterTitle = bodyStart + title.index + title[0].length;
  return `${jobFile.slice(0, afterTitle)}\n\n${block}${jobFile.slice(afterTitle)}`;
}

function linesOf(bullets: readonly string[]): string {
  return bullets.length === 0 ? "" : `${bullets.join("\n")}\n`;
}

/** Holds one member's shelf (rules.md + candidates.md) through a read-modify-write, so a school run and a promotion can't drop each other's changes. */
export function withShelfLock<T>(folder: string, work: () => T): T {
  return withFileLock(join(folder, ".shelf"), work);
}

export function saveCandidates(folder: string, candidates: readonly Candidate[]): void {
  writeFileAtomic(join(folder, "candidates.md"), linesOf(candidates.map((candidate) => `- ${candidate.rule} (lesson: ${candidate.lesson})`)));
}

/** Saves the rules to rules.md, each with the day it was earned, and redraws the lessons block (rules plus the ones being tried) in the member's job file, if it has one. `bar` says which uses count toward their order. */
export function saveRules(folder: string, jobFilePath: string, rules: readonly Rule[], bar: Bar = barOf(FIRST_STAGE)): void {
  writeFileAtomic(join(folder, "rules.md"), linesOf(rules.map((rule) => `- ${rule.rule} (lesson: ${rule.lesson}; promoted ${rule.promoted})`)));
  if (!existsSync(jobFilePath)) return;
  const trying = candidatesIn(folder);
  const used = usesOnShelf(folder, trying);
  const uses = trying.map((candidate) => usesOf(candidate, used, bar));
  updateFileLocked(jobFilePath, (jobFile) => (jobFile === null ? null : jobFileWithLessons(jobFile, rules, trying, uses)));
}

/** Runs promotion on one member's shelf at its stage's bar; writes only when something moved. Returns the rules earned today. */
export function promoteEarned(folder: string, jobFilePath: string, today: string, bar: Bar = barOf(FIRST_STAGE)): Rule[] {
  return withShelfLock(folder, () => promoteEarnedUnlocked(folder, jobFilePath, today, bar));
}

function promoteEarnedUnlocked(folder: string, jobFilePath: string, today: string, bar: Bar): Rule[] {
  const rules = rulesIn(folder);
  const candidates = candidatesIn(folder);
  const after = rulesEarned(rules, candidates, usesOnShelf(folder), today, bar);
  if (after.rules.length === rules.length && after.rules.every((rule, at) => rule === rules[at])) return [];
  saveCandidates(folder, after.candidates);
  saveRules(folder, jobFilePath, after.rules, bar);
  return after.rules.filter((rule) => !rules.includes(rule));
}

/**
 * Step 132's one-off move: rules written before rules were earned go back to
 * candidates. Those were backfilled one per learned.md entry in order, so
 * each takes its entry's topic as its lesson when the counts line up.
 */
export function rulesMovedToCandidates(folder: string, jobFilePath: string): void {
  withShelfLock(folder, () => rulesMovedToCandidatesUnlocked(folder, jobFilePath));
}

function rulesMovedToCandidatesUnlocked(folder: string, jobFilePath: string): void {
  const rules = rulesIn(folder).filter((rule) => rule.promoted === "");
  const log = existsSync(join(folder, "learned.md")) ? readFileSync(join(folder, "learned.md"), "utf8") : "";
  const topics = entriesOf(log).map((entry) => entry.text.split("\n")[0].trim());
  const moved = rules.map((rule, at) => ({ rule: rule.rule, lesson: topics.length === rules.length && topics[at] !== "" ? topics[at] : rule.rule }));
  saveCandidates(folder, moved.reduce(candidatesWith, candidatesIn(folder)));
  saveRules(folder, jobFilePath, rulesIn(folder).filter((rule) => rule.promoted !== ""));
}

/** The member's own LESSON lines from real jobs, newest last (scripts/crew/after-task.mjs files them). */
export function jobLessonsIn(folder: string, atMost = 8): string[] {
  const path = join(folder, "jobs.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const job = JSON.parse(line) as { at?: unknown; project?: unknown; lesson?: unknown };
        return typeof job.at === "string" && typeof job.lesson === "string" ? [`${job.at.slice(0, 10)}${typeof job.project === "string" ? ` (${job.project})` : ""}: ${job.lesson}`] : [];
      } catch {
        return [];
      }
    })
    .slice(-atMost);
}

/** creations/<slug> folders that didn't exist before the run, from the files it changed. */
export function newCreationsOf(before: ReadonlyMap<string, string>, created: readonly string[]): string[] {
  const slugOf = (path: string) => path.split(/[\\/]/).slice(0, 2).join("/");
  const had = new Set([...before.keys()].filter((name) => name.startsWith("creations/")).map(slugOf));
  return [...new Set(created.map(slugOf))].filter((slug) => !had.has(slug));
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

/** The lesson whose uses since `since` meet the bar, or null. */
export function lessonAtBarOf(folder: string, bar: Bar, since: string): string | null {
  const used = usesOnShelf(folder).filter((line) => line.at >= since);
  return [...rulesIn(folder), ...candidatesIn(folder)].find((rule) => hasIt(rule, used, bar))?.rule ?? null;
}

/** One of the member's rules another member named in a USED line, or null. */
export function ruleSharedOf(schoolFolder: string, member: string, others: readonly string[]): string | null {
  const rules = rulesIn(join(schoolFolder, member));
  const used = others.filter((other) => other !== member).flatMap((other) => usedLinesIn(join(schoolFolder, other)));
  return rules.find((rule) => usesOf(rule, used, { uses: 1, jobTypes: 1, fixCounts: true, sharedRule: false }) > 0)?.rule ?? null;
}

/**
 * The office's round after school: the calendar kept ahead of today, new
 * members started at Pre-K, stage moves at a window's end, and the tier rule.
 * Returns plain lines for Keani's log.
 */
export function officeRound(schoolFolder: string, members: readonly string[], crewFile: string | null, now: Date): string[] {
  const today = localDayOf(now.toISOString());
  const calendar = ensureCalendar(schoolFolder, today);
  const ended = lastEndedWindowOf(calendar, today);
  const lines: string[] = [];
  for (const member of members) {
    const folder = join(schoolFolder, member);
    const stage = startSchool(schoolFolder, member, now, `Joined school at Pre-K on ${today}.`);
    const proof = standingProofOf(folder, member, crewFile);
    const goals = goalsWithProof(goalsIn(folder), proof);
    const next = promotionOf(
      stage,
      {
        windowEnded: ended?.end ?? null,
        goalsTotal: goals.length,
        goalsAtTarget: goals.filter((goal) => goal.done >= (goal.target ?? goal.steps)).length,
        barMet: lessonAtBarOf(folder, barOf(stageNamed(stage.name) as Stage), stage.since),
        sharedRule: ruleSharedOf(schoolFolder, member, members),
      },
      isHeld(schoolFolder, member),
    );
    if (next !== null) {
      promote(schoolFolder, member, stage, next.to, now, next.reason, "hub");
      lines.push(`${member} moved up: ${stage.name} -> ${next.to.name}. ${next.reason}`);
    }
  }
  for (const move of updateTiers(schoolFolder, members, crewFile, now)) lines.push(`${move.member}: tier ${move.from} -> ${move.to}. ${move.reason}`);
  return lines;
}

/** `--member <name>`: the crew member who picked studying as their move (step 170); an unknown name falls back to whoever's next. */
export function memberNamedIn(args: readonly string[], members: readonly CrewMember[]): CrewMember | undefined {
  const at = args.indexOf("--member");
  return at === -1 ? undefined : members.find((member) => member.name === args[at + 1]);
}

function main(): void {
  const members = crewMembersIn();
  mkdirSync(SCHOOL_FOLDER, { recursive: true });
  const state = stateOf(SCHOOL_FOLDER);
  const now = new Date();
  const member = memberNamedIn(process.argv.slice(2), members) ?? nextMemberOf(members, state, now);
  if (member === undefined) {
    console.log("crew school: no crew members found.");
    return;
  }
  const folder = join(SCHOOL_FOLDER, member.name);
  mkdirSync(folder, { recursive: true });
  const before = shelfSnapshotOf(folder);
  const logPath = join(folder, "learned.md");
  // The turn is taken before the run, so a run that fails doesn't keep the same member stuck at school.
  const started = withTryStarted(state, member.name, now);
  writeFileSync(join(SCHOOL_FOLDER, "school.json"), JSON.stringify(started, null, 2));
  const ran = spawnSync("claude", schoolArgsOf(member, schoolPromptOf(member, folder, now), folder, chatsFolderOf(hubDatabasePath())), { cwd: folder, encoding: "utf8", timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  noteLoginOf(dirname(SCHOOL_FOLDER), resultLineOf(ran.stdout ?? ""));
  let said = "";
  try {
    said = (JSON.parse(ran.stdout ?? "") as { result?: string }).result ?? "";
  } catch {
    said = ran.stdout ?? "";
  }
  const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  const result = schoolResultOf(before, shelfSnapshotOf(folder), log);
  if (result.logged || result.created.length > 0) {
    const tried = started.tries?.[member.name];
    // Read again: only this member's try changes, whatever else moved meanwhile.
    const latest = stateOf(SCHOOL_FOLDER);
    if (tried !== undefined) writeFileSync(join(SCHOOL_FOLDER, "school.json"), JSON.stringify({ ...latest, tries: { ...latest.tries, [member.name]: { ...tried, ok: true } } }, null, 2));
  }
  const crewFile = crewFileOf();
  goalsAfterRun(folder, member.name, said, { creations: newCreationsOf(before, result.created), exams: passingExamsOf(folder), jobs: jobsWithUsedLinesOf(folder, member.name, crewFile) }, crewFile, now);
  renderBlender(folder, result.created);
  const newRule = result.logged ? newRuleOf(said) : null;
  const lesson = entriesOf(log).at(-1)?.text.split("\n")[0].trim() || newRule;
  if (newRule !== null && lesson !== null) {
    withShelfLock(folder, () => {
      saveCandidates(folder, candidatesWith(candidatesIn(folder), { lesson, rule: newRule }));
      // The job file shows the rules being tried, so the member can name one in a USED line on a real job.
      saveRules(folder, join(AGENTS_FOLDER, `${member.name}.md`), rulesIn(folder), barNowOf(SCHOOL_FOLDER, member.name));
    });
    addCrewNote(dirname(SCHOOL_FOLDER), { by: member.name, at: now.toISOString(), topic: lesson, from: "school", text: newRule });
  }
  const stageNow = stageOf(SCHOOL_FOLDER, member.name);
  if (stageNow !== null && needsStageGoals(stageNow, goalsIn(folder), stageHistoryIn(SCHOOL_FOLDER, member.name).at(-1)?.kind === "promoted")) addStageGoals(folder, newGoalsOf(said), stageNow.name, now);
  // Promotion runs for the whole crew here: a lesson can help on a real job any day, not just on its owner's school day.
  const today = now.toISOString().slice(0, 10);
  const earned = members.flatMap((each) => {
    const shelf = join(SCHOOL_FOLDER, each.name);
    return existsSync(shelf) ? promoteEarned(shelf, join(AGENTS_FOLDER, `${each.name}.md`), today, barNowOf(SCHOOL_FOLDER, each.name)).map((rule) => `${each.name}: ${rule.rule}`) : [];
  });
  const office = officeRound(SCHOOL_FOLDER, members.map((each) => each.name).filter((name) => existsSync(join(SCHOOL_FOLDER, name))), crewFile, now);
  for (const line of office) logHubEvent(chatsFolderOf(hubDatabasePath()), { kind: "crew_office", project: "crew-school", words: line });
  trimmedLog(folder);
  trimLibrary(SCHOOL_FOLDER);
  const words = schoolWordsOf(member.name, result, learnedLineOf(said), ran.error?.message ?? `exit ${ran.status}`);
  const mirrored = result.logged || result.created.length > 0 ? ` ${mirrorToNotion(dirname(SCHOOL_FOLDER), SCHOOL_FOLDER, member.name, folder)}.` : "";
  console.log(`${words}${mirrored}${earned.length > 0 ? ` New rule earned: ${earned.join("; ")}.` : ""}${office.length > 0 ? ` ${office.join(" ")}` : ""}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
