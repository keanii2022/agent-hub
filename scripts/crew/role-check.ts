// The crew's role check (step 142): proof the crew learns, measured. Each
// member answers its fixed tasks (config/role-checks.ts) as itself, its agent
// file as the whole system prompt. Step 142b makes it a fair test: the same
// tasks, model and day, once with the member's learned.md in the prompt and
// once without it or any earned rule, so the difference is what the lessons
// did. Answers are graded here by script, never by a model, and each run
// appends one line to data/crew-school/<member>/checks.jsonl.
//
// A member is checked when it has no check yet (the baseline), or when it has
// studied since its last check and that check is a week old. The crew clock
// starts this after school runs; a hard cap stops a run before it can spend
// more than TOTAL_BUDGET_USD.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROLE_CHECKS, type PassBar, type RoleTask } from "../../config/role-checks";
import { appendCapped } from "../../lib/hub/capped-log";

const HUB_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHOOL_FOLDER = join(HUB_FOLDER, "data", "crew-school");
const AGENTS_FOLDER = join(homedir(), ".claude", "agents");
export const CHECK_MODEL = "haiku";
/** Per answer, and a member gives two (with and without lessons): far above what one should cost. */
export const MEMBER_BUDGET_USD = 0.04;
/** The whole run stops before a member could push spending past this; the full crew's 20 answers fit under it. */
export const TOTAL_BUDGET_USD = 0.9;
export const CHECK_AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_TIMEOUT_MS = 3 * 60 * 1000;
const SAID_LETTERS_KEPT = 400;
/** Only the end of a long log goes in: the newest lessons are the ones under test. */
const LOG_LETTERS_AT_MOST = 12_000;
export const CHECKS_FILE = "checks.jsonl";

export type TaskResult = { id: string; pass: boolean; missed: string[]; said: string };
/** `unread`: the start of a reply with no task headings in it, kept so a zero can be checked by eye. */
export type CheckSide = { passed: number; total: number; score: number; tasks: TaskResult[]; unread?: string };
/** The top-level score is with lessons; `without` is the same tasks with no lessons (null when there were none to take away). */
export type CheckRecord = CheckSide & { at: string; model: string; checks: string; lessons: number; without: CheckSide | null; costUsd: number | null };

/** Which version of a member's tasks a run used: scores are only compared within the same tasks. */
export function checksVersionOf(tasks: readonly RoleTask[]): string {
  const shape = tasks.map((task) => [task.id, task.prompt, String(Object.values(task.pass))]);
  return createHash("sha256").update(JSON.stringify(shape)).digest("hex").slice(0, 10);
}

export function wordCountOf(text: string): number {
  return text.split(/\s+/).filter((piece) => /[\p{L}\p{N}]/u.test(piece)).length;
}

/** The ways an answer misses its bar, in plain words; empty means it passed. */
export function missesOf(answer: string, bar: PassBar): string[] {
  const said = answer.trim();
  if (said === "") return ["no answer"];
  const misses: string[] = [];
  for (const pattern of bar.all ?? []) if (!pattern.test(said)) misses.push(`missing ${pattern}`);
  if (bar.any !== undefined && !bar.any.some((pattern) => pattern.test(said))) misses.push(`none of ${bar.any.join(" ")}`);
  for (const pattern of bar.none ?? []) if (pattern.test(said)) misses.push(`has ${pattern}`);
  if (bar.maxWords !== undefined && wordCountOf(said) > bar.maxWords) misses.push(`${wordCountOf(said)} words, over ${bar.maxWords}`);
  const nonEmpty = said.split("\n").filter((line) => line.trim() !== "");
  if (bar.lines !== undefined && nonEmpty.length !== bar.lines) misses.push(`${nonEmpty.length} lines, not ${bar.lines}`);
  if (bar.lead !== undefined) {
    const lead = nonEmpty.slice(0, bar.lead.lines).join("\n");
    for (const pattern of bar.lead.all) if (!pattern.test(lead)) misses.push(`first ${bar.lead.lines} lines miss ${pattern}`);
  }
  return misses;
}

export function checkPromptOf(tasks: readonly RoleTask[]): string {
  return [
    `Role check: ${tasks.length} short tasks for your job. You have no tools; answer from what you know, as you would on real work.`,
    "Answer every task. Put each answer under its own heading line `### <task id>` and nothing before the first heading.",
    "",
    ...tasks.flatMap((task) => [`Task ${task.id}:`, task.prompt, ""]),
  ].join("\n");
}

/** Each task's answer: the text under its `### <id>` heading, or "" when the reply has none. */
export function answersOf(reply: string, ids: readonly string[]): Record<string, string> {
  const answers: Record<string, string> = Object.fromEntries(ids.map((id) => [id, ""]));
  // Only task headings split the reply: an answer may have headings of its own.
  const headings = [...reply.matchAll(/^#{2,4}\s*(?:task[\s:-]+)?`?([\w-]+)`?:?\s*$/gim)].filter((heading) => heading[1].toLowerCase() in answers);
  headings.forEach((heading, index) => {
    const id = heading[1].toLowerCase();
    const end = headings[index + 1]?.index ?? reply.length;
    answers[id] = reply.slice(heading.index + heading[0].length, end).trim();
  });
  return answers;
}

export function gradeOf(reply: string, tasks: readonly RoleTask[]): CheckSide {
  const answers = answersOf(reply, tasks.map((task) => task.id));
  const results = tasks.map((task) => {
    const missed = missesOf(answers[task.id], task.pass);
    return { id: task.id, pass: missed.length === 0, missed, said: answers[task.id].slice(0, SAID_LETTERS_KEPT) };
  });
  const passed = results.filter((result) => result.pass).length;
  const side: CheckSide = { passed, total: tasks.length, score: Math.round((100 * passed) / tasks.length), tasks: results };
  return Object.values(answers).every((answer) => answer === "") ? { ...side, unread: reply.slice(0, SAID_LETTERS_KEPT) } : side;
}

export function checksIn(memberFolder: string): CheckRecord[] {
  const file = join(memberFolder, CHECKS_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    try {
      const record = JSON.parse(line) as CheckRecord;
      return typeof record.at === "string" && Array.isArray(record.tasks) ? [record] : [];
    } catch {
      return [];
    }
  });
}

/** The newest `## <date>` heading in the member's learning log, or null. */
export function newestLessonDateIn(memberFolder: string): string | null {
  const file = join(memberFolder, "learned.md");
  if (!existsSync(file)) return null;
  const dates = [...readFileSync(file, "utf8").matchAll(/^#{1,3}\s+(\d{4}-\d{2}-\d{2})\b/gm)].map((found) => found[1]);
  return dates.sort().at(-1) ?? null;
}

/** The Mac's own calendar day of a stored time: log headings are written in local days, stamps in UTC. */
export function localDayOf(iso: string): string {
  const at = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Whether a member is due: never checked, or studied since a check at least a week old. */
export function isDue(checks: readonly CheckRecord[], newestLesson: string | null, now: Date): boolean {
  const last = checks.at(-1);
  if (last === undefined) return true;
  if (now.getTime() - Date.parse(last.at) < CHECK_AGAIN_AFTER_MS) return false;
  return newestLesson !== null && newestLesson > localDayOf(last.at);
}

/** The agent file without its front matter: who the member is and the rules it has earned. */
export function agentPromptOf(agentFile: string): string {
  return agentFile.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

/** The member with nothing learned: the agent file with its rules block and Keani's notes block taken out. */
export function withoutLessonsPromptOf(agentFile: string): string {
  return agentPromptOf(agentFile)
    .replace(/<!-- lessons:start -->[\s\S]*?<!-- lessons:end -->\n*/, "")
    .replace(/<!-- notes:start -->[\s\S]*?<!-- notes:end -->\n*/, "")
    .trim();
}

/** The member with what it learned: the whole agent file plus its learning log. */
export function withLessonsPromptOf(agentFile: string, learned: string): string {
  return `${agentPromptOf(agentFile)}\n\n## Your learning log (learned.md)\nWhat you studied in your own training. Use it on real work.\n\n${learned.slice(-LOG_LETTERS_AT_MOST).trim()}`;
}

export function learnedIn(memberFolder: string): string {
  const file = join(memberFolder, "learned.md");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

const lessonCountOf = (learned: string) => (learned.match(/^#{1,3}\s+\d{4}-\d{2}-\d{2}\b/gm) ?? []).length;

export function checkArgsOf(systemPrompt: string, prompt: string): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    CHECK_MODEL,
    "--max-budget-usd",
    String(MEMBER_BUDGET_USD),
    "--system-prompt",
    systemPrompt,
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "project",
    "--no-session-persistence",
    "--",
    prompt,
  ];
}

export type ClaudeAnswer = { said: string; costUsd: number | null; failure: string | null };

export type CheckWorld = {
  schoolFolder: string;
  now: Date;
  agentFileOf: (member: string) => string | null;
  ask: (args: string[]) => ClaudeAnswer;
  members?: readonly string[];
};

/** Checks every due member in turn, keeping under the total cap: the log lines it ends with. */
export function runRoleChecks(world: CheckWorld): string[] {
  const lines: string[] = [];
  let spent = 0;
  for (const member of world.members ?? Object.keys(ROLE_CHECKS)) {
    const tasks = ROLE_CHECKS[member];
    if (tasks === undefined) continue;
    const folder = join(world.schoolFolder, member);
    if (!isDue(checksIn(folder), newestLessonDateIn(folder), world.now)) continue;
    const agentFile = world.agentFileOf(member);
    if (agentFile === null) {
      lines.push(`${member}: skipped, no agent file.`);
      continue;
    }
    const learned = learnedIn(folder);
    const lessons = lessonCountOf(learned);
    const asks = lessons === 0 ? 1 : 2;
    if (spent + asks * MEMBER_BUDGET_USD > TOTAL_BUDGET_USD) {
      lines.push(`${member}: skipped, the run's $${TOTAL_BUDGET_USD} cap is reached ($${spent.toFixed(3)} spent).`);
      continue;
    }
    const prompt = checkPromptOf(tasks);
    // With no lessons both prompts would be the same, so one answer serves.
    const answers =
      lessons === 0
        ? [world.ask(checkArgsOf(withoutLessonsPromptOf(agentFile), prompt))]
        : [world.ask(checkArgsOf(withLessonsPromptOf(agentFile, learned), prompt)), world.ask(checkArgsOf(withoutLessonsPromptOf(agentFile), prompt))];
    spent += answers.reduce((sum, answer) => sum + (answer.costUsd ?? MEMBER_BUDGET_USD), 0);
    const failed = answers.find((answer) => answer.failure !== null || answer.said.trim() === "");
    if (failed !== undefined) {
      lines.push(`${member}: no check saved, the run failed (${failed.failure ?? "empty answer"}).`);
      continue;
    }
    const costs = answers.map((answer) => answer.costUsd);
    const record: CheckRecord = {
      at: world.now.toISOString(),
      model: CHECK_MODEL,
      checks: checksVersionOf(tasks),
      lessons,
      ...gradeOf(answers[0].said, tasks),
      without: lessons === 0 ? null : gradeOf(answers[1].said, tasks),
      costUsd: costs.includes(null) ? null : costs.reduce((sum: number, cost) => sum + (cost ?? 0), 0),
    };
    appendCapped(join(folder, CHECKS_FILE), record);
    lines.push(
      record.without === null
        ? `${member}: ${record.passed} of ${record.total} passed (no lessons yet).`
        : `${member}: with lessons ${record.passed} of ${record.total}, without ${record.without.passed} of ${record.total}.`,
    );
  }
  lines.push(`role check: $${spent.toFixed(3)} spent.`);
  return lines;
}

export function askClaude(args: string[]): ClaudeAnswer {
  // An empty folder, so no project's CLAUDE.md or settings ride along.
  const cwd = mkdtempSync(join(tmpdir(), "role-check-"));
  try {
    const ran = spawnSync("claude", args, { cwd, encoding: "utf8", timeout: RUN_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 });
    const failure = ran.error?.message ?? (ran.status === 0 ? null : `exit ${ran.status}`);
    try {
      const parsed = JSON.parse(ran.stdout ?? "") as { result?: string; total_cost_usd?: number; is_error?: boolean };
      return { said: parsed.result ?? "", costUsd: typeof parsed.total_cost_usd === "number" ? parsed.total_cost_usd : null, failure: failure ?? (parsed.is_error === true ? "claude said it failed" : null) };
    } catch {
      return { said: "", costUsd: null, failure: failure ?? "unreadable answer" };
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function main(): void {
  const at = process.argv.indexOf("--school");
  const schoolFolder = at === -1 ? SCHOOL_FOLDER : resolve(process.argv[at + 1]);
  const lines = runRoleChecks({
    schoolFolder,
    now: new Date(),
    agentFileOf: (member) => {
      const file = join(AGENTS_FOLDER, `${member}.md`);
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    },
    ask: askClaude,
  });
  for (const line of lines) console.log(line);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
