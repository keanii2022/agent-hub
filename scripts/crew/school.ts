// Crew school: one crew member per run studies something that makes them
// better at their own job, and makes something from it, on their own time.
// It never touches a project. Each member keeps their own shelf under
// data/crew-school/<member>/: learned.md (a running log, newest last) and
// creations/ (stories, papers, designs, drawings as SVG, Blender scenes as
// Python scripts). The folder gate lets them write only there.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CREW_MISSION } from "../../config/crew-mission";
import { folderGateSettingsOf } from "../hub/folder-gate-settings";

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

function stateOf(schoolFolder: string): SchoolState {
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
    "Do two things, small:",
    "1. Learn one thing that makes you better at your job. Search the web, read real sources, and don't repeat what the log already covers unless you go deeper. Add an entry at the end of learned.md: a `## <date> <topic>` heading, what you learned in plain words, the sources as links, and one line on how you'll use it.",
    "2. Make one thing from it in creations/<topic>/: a short story, a research note or paper, a UX/UI design (HTML or SVG), a drawing of a real-world object (SVG), or a Blender scene as a Python script for `blender -b -P` that renders a still. Pick what fits your role.",
    "Write only inside your shelf. No accounts, no money, nothing public, no projects.",
    "End your reply with one line: `LEARNED: <one short line for Keani, plain words>`.",
  ].join("\n");
}

export function schoolArgsOf(member: CrewMember, prompt: string, folder: string): string[] {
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
  mkdirSync(join(folder, "creations"), { recursive: true });
  // The turn is taken before the run, so a run that fails doesn't keep the same member stuck at school.
  writeFileSync(join(SCHOOL_FOLDER, "school.json"), JSON.stringify({ runs: state.runs + 1, last: { ...state.last, [member.name]: now.toISOString() } }, null, 2));
  const ran = spawnSync("claude", schoolArgsOf(member, schoolPromptOf(member, folder, now), folder), { cwd: folder, encoding: "utf8", timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  let said = "";
  try {
    said = (JSON.parse(ran.stdout ?? "") as { result?: string }).result ?? "";
  } catch {
    said = ran.stdout ?? "";
  }
  trimmedLog(folder);
  const learned = learnedLineOf(said);
  console.log(`crew school: ${member.name} ${learned === null ? `didn't finish (${ran.error?.message ?? `exit ${ran.status}`})` : `learned ${learned}`}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
