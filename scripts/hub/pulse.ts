// The pulse (step 96): a light look at this Mac every 2 hours (the crew clock
// runs `npm run crew:pulse`): RAM, heat, disk, failed logins and anything
// unknown listening on the network, plus what the crew started since the last
// pulse. Read-only system commands, never sudo. Pulses live in one capped file,
// pulses.json next to the chats folder; the phone reads it at /api/pulse.

import { hubEventsSince } from "./hub-events";
import { plainWordsOf, syncLogsToNotion } from "./notion-logs";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hubDatabasePath, hubFrozenAt } from "../../lib/hub";
import { deskNow } from "./chat-read";
import { chatsFolderOf } from "./talk-to-house";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { reportsOf } from "../../lib/hub/issue-status";

/** One week of pulses at one every 2 hours. */
export const PULSES_KEPT_AT_MOST = 84;
export const PULSE_LOOKS_BACK_MS = 2 * 60 * 60 * 1000;
export const CREW_LINES_AT_MOST = 10;
export const RAM_PROBLEM_PERCENT = 90;
export const DISK_PROBLEM_FREE_PERCENT = 10;
const COMMAND_WAITS_AT_MOST_MS = 10_000;
/** `log show` walks the whole unified log for the window, so it gets longer than the rest. */
const LOG_WAITS_AT_MOST_MS = 60_000;
/** Only the log's tail is read: the clock appends to it every few minutes, forever. */
const CLOCK_LOG_TAIL_BYTES = 256 * 1024;
const REPORTS_SHOWN_AT_MOST = 10;
const COULDNT_CHECK = "couldn't check";

/**
 * Listeners that are expected on this Mac. lsof cuts command names to 9
 * letters, so these match by prefix. Anything bound only to loopback is
 * ignored: nothing off this Mac can reach it.
 */
export const KNOWN_LISTENERS: readonly string[] = ["rapportd", "IPNExtens", "tailscale", "Tailscale", "ControlCe", "sharingd", "Spotify", "AirPlayXP"];
/** The hub (4180, 4181) and the usual dev servers. */
export const KNOWN_PORTS: ReadonlySet<number> = new Set([4180, 4181, 3000, 4173, 5173]);

export const FAILED_LOGIN_PREDICATE = [
  '(process == "loginwindow" OR process == "sshd" OR process == "sudo" OR process == "screensharingd" OR process == "authorizationhost")',
  'AND (eventMessage CONTAINS[c] "authentication failed" OR eventMessage CONTAINS[c] "Failed password" OR eventMessage CONTAINS[c] "incorrect password")',
].join(" ");

/** Runs a read-only command and returns what it printed, or null when it failed or took too long. */
export type Runner = (command: string, args: readonly string[], waitsAtMostMs: number) => string | null;

export type PulseCheckName = "ram" | "heat" | "disk" | "logins" | "network";
export type PulseCheck = { name: PulseCheckName; words: string; problem: boolean };
export type Pulse = { at: string; checks: PulseCheck[]; crew: string[]; crewMore: number; commitsToday: { project: string; count: number }[]; skipped?: string[] };

const SKIPPED_LINES_AT_MOST = 12;

export const runCommand: Runner = (command, args, waitsAtMostMs) => {
  try {
    return execFileSync(command, args, { encoding: "utf8", timeout: waitsAtMostMs, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 * 1024 * 1024 });
  } catch {
    return null;
  }
};

const couldntCheck = (name: PulseCheckName, label: string): PulseCheck => ({ name, words: `${label} ${COULDNT_CHECK}`, problem: false });

const pagesOf = (vmStat: string, label: string) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(vmStat)?.[1] ?? 0);

export function ramCheckOf(run: Runner): PulseCheck {
  const vmStat = run("vm_stat", [], COMMAND_WAITS_AT_MOST_MS);
  const memSize = Number(run("sysctl", ["-n", "hw.memsize"], COMMAND_WAITS_AT_MOST_MS)?.trim());
  const pageSize = Number(/page size of (\d+) bytes/.exec(vmStat ?? "")?.[1]);
  if (vmStat === null || !(memSize > 0) || !(pageSize > 0)) return couldntCheck("ram", "RAM");
  const usedPages = pagesOf(vmStat, "Pages active") + pagesOf(vmStat, "Pages wired down") + pagesOf(vmStat, "Pages occupied by compressor");
  const percent = Math.min(100, Math.round(((usedPages * pageSize) / memSize) * 100));
  return { name: "ram", words: `RAM ${percent}%`, problem: percent >= RAM_PROBLEM_PERCENT };
}

export function heatCheckOf(run: Runner): PulseCheck {
  const therm = run("pmset", ["-g", "therm"], COMMAND_WAITS_AT_MOST_MS);
  if (therm === null) return couldntCheck("heat", "heat");
  const speedLimit = Number(/CPU_Speed_Limit\s*=\s*(\d+)/i.exec(therm)?.[1] ?? 100);
  if (speedLimit < 100) return { name: "heat", words: `hot, CPU slowed to ${speedLimit}%`, problem: true };
  const warning = Number(/thermal warning level[^\d]*(\d+)/i.exec(therm)?.[1] ?? 0);
  return warning > 0 ? { name: "heat", words: "warm, thermal warning", problem: true } : { name: "heat", words: "cool", problem: false };
}

export function diskCheckOf(run: Runner): PulseCheck {
  const df = run("df", ["-k", "/"], COMMAND_WAITS_AT_MOST_MS);
  const [, blocks, , available] = df?.trim().split("\n")[1]?.trim().split(/\s+/) ?? [];
  const total = Number(blocks);
  const free = Number(available);
  if (!(total > 0) || !(free >= 0)) return couldntCheck("disk", "disk");
  // Free over the whole disk: on APFS "Used" for / is only the system volume.
  const percent = Math.round((free / total) * 100);
  return { name: "disk", words: `disk ${percent}% free`, problem: percent < DISK_PROBLEM_FREE_PERCENT };
}

export function loginsCheckOf(run: Runner): PulseCheck {
  const hours = Math.round(PULSE_LOOKS_BACK_MS / (60 * 60 * 1000));
  const log = run("/usr/bin/log", ["show", "--last", `${hours}h`, "--style", "compact", "--predicate", FAILED_LOGIN_PREDICATE], LOG_WAITS_AT_MOST_MS);
  if (log === null) return couldntCheck("logins", "failed logins");
  const failed = log.split("\n").filter((line) => /^\d{4}-\d{2}-\d{2}/.test(line)).length;
  if (failed === 0) return { name: "logins", words: "no failed logins", problem: false };
  return { name: "logins", words: `${failed} failed login${failed === 1 ? "" : "s"}`, problem: true };
}

const isLoopback = (address: string) => address.startsWith("127.") || address === "[::1]" || address === "localhost";

/** Listeners reachable from off this Mac that aren't known, as "command :port", each once. */
export function unknownListenersIn(lsof: string): string[] {
  const unknown = new Set<string>();
  for (const line of lsof.split("\n").slice(1)) {
    const command = line.split(/\s+/)[0] ?? "";
    const name = /\s(\S+):(\d+) \(LISTEN\)/.exec(line);
    if (command === "" || name === null) continue;
    const [, address, port] = name;
    if (isLoopback(address) || KNOWN_PORTS.has(Number(port)) || KNOWN_LISTENERS.some((known) => command.startsWith(known))) continue;
    unknown.add(`${command} :${port}`);
  }
  return [...unknown];
}

export function networkCheckOf(run: Runner): PulseCheck {
  const lsof = run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], COMMAND_WAITS_AT_MOST_MS);
  if (lsof === null) return couldntCheck("network", "network");
  const unknown = unknownListenersIn(lsof);
  if (unknown.length === 0) return { name: "network", words: "nothing new listening", problem: false };
  return { name: "network", words: `unknown listening: ${unknown.join(", ")}`, problem: true };
}

export function pulseChecksOf(run: Runner): PulseCheck[] {
  return [ramCheckOf(run), heatCheckOf(run), diskCheckOf(run), loginsCheckOf(run), networkCheckOf(run)];
}

/** What the clock started (or couldn't) between `since` and `until`, oldest first, from its log lines. */
export function crewMovesIn(clockLog: string, since: Date, until: Date): string[] {
  const moves: string[] = [];
  for (const line of clockLog.split("\n")) {
    const entry = /^(\d{4}-\d{2}-\d{2}T\S+Z) (\{.*\})$/.exec(line.trim());
    if (entry === null) continue;
    const at = Date.parse(entry[1]);
    if (!(at > since.getTime() && at <= until.getTime())) continue;
    try {
      const outcome = JSON.parse(entry[2]) as { outcome?: string; words?: string };
      if ((outcome.outcome === "started" || outcome.outcome === "not_started" || outcome.outcome === "fixed") && typeof outcome.words === "string") moves.push(outcome.words);
    } catch {
      continue;
    }
  }
  return moves;
}

export function clockLogOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "crew-clock.log");
}

export function pulsesFileOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "pulses.json");
}

function tailOf(file: string, bytes: number): string {
  if (!existsSync(file)) return "";
  const handle = openSync(file, "r");
  try {
    const size = fstatSync(handle).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(handle, buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } finally {
    closeSync(handle);
  }
}

export function readPulses(file: string): Pulse[] {
  if (!existsSync(file)) return [];
  try {
    const pulses = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return Array.isArray(pulses) ? (pulses as Pulse[]) : [];
  } catch {
    return [];
  }
}

export function savePulse(file: string, pulse: Pulse): Pulse[] {
  const pulses = [pulse, ...readPulses(file)].slice(0, PULSES_KEPT_AT_MOST);
  mkdirSync(dirname(file), { recursive: true });
  const fresh = `${file}.fresh`;
  writeFileSync(fresh, `${JSON.stringify(pulses, null, 2)}\n`);
  renameSync(fresh, file);
  return pulses;
}

export type PulseDoors = {
  now: Date;
  chatsFolder: string;
  run: Runner;
  commitsToday: () => { project: string; count: number }[];
};

/** Takes one pulse, saves it on top of the file and returns it. */
export function takePulse(doors: PulseDoors): Pulse {
  const file = pulsesFileOf(doors.chatsFolder);
  const previous = readPulses(file)[0];
  const since = previous === undefined ? new Date(doors.now.getTime() - PULSE_LOOKS_BACK_MS) : new Date(previous.at);
  const moves = crewMovesIn(tailOf(clockLogOf(doors.chatsFolder), CLOCK_LOG_TAIL_BYTES), since, doors.now);
  let commitsToday: Pulse["commitsToday"] = [];
  try {
    commitsToday = doors.commitsToday();
  } catch {
    commitsToday = [];
  }
  const pulse: Pulse = {
    at: doors.now.toISOString(),
    checks: pulseChecksOf(doors.run),
    crew: moves.slice(-CREW_LINES_AT_MOST).reverse(),
    crewMore: Math.max(0, moves.length - CREW_LINES_AT_MOST),
    commitsToday,
    skipped: [...new Set(hubEventsSince(doors.chatsFolder, since, ["skipped"]).map((event) => event.words))].slice(-SKIPPED_LINES_AT_MOST).reverse(),
  };
  savePulse(file, pulse);
  return pulse;
}

/** The phone's /api/pulse answer: every kept pulse, newest first, and the newest one in plain words. */
export function phonePulseReadOf(chatsFolder: string, needYou = 0): [number, unknown] {
  const pulses = readPulses(pulsesFileOf(chatsFolder));
  const reports = reportsOf(hubDataFolderOf(chatsFolder))
    .slice(0, REPORTS_SHOWN_AT_MOST)
    .map(({ id, at, text, status, note }) => ({ id, at, text, status, note }));
  return [200, { pulses, glance: pulseGlanceOf(pulses[0], needYou), reports }];
}

export type CountedWords = { words: string; count: number };
export type PulseGlance = { line: string; flagged: boolean; needYou: number; crew: CountedWords[]; skipped: CountedWords[] };

const SKIPPED_LEAD = "Skipped while you were away:";

/** One clock line as a short plain-words group, e.g. "Started /parallel in year-2029." -> "Built in year-2029". */
export function crewGroupOf(words: string): string {
  const line = words.trim().replace(/\.$/, "");
  if (/^Started crew:school$/.test(line)) return "Studied";
  if (/^Started money:run$/.test(line)) return "Ran the money check";
  if (/^Started Hexx on your problem report$/.test(line)) return "Picked up your problem report";
  if (/used its .* window, so it's resting/.test(line)) return "Rested at its limit";
  const build = /^Started \/parallel in (\S+)$/.exec(line);
  if (build) return `Built in ${build[1]}`;
  const polish = /^Started an improvement round in (\S+)$/.exec(line);
  if (polish) return `Polished ${polish[1]}`;
  const still = /^(\/parallel|an improvement round) in (\S+) is still/.exec(line);
  if (still) return `Still ${still[1] === "/parallel" ? "building in" : "polishing"} ${still[2]}`;
  return line.replace(/^Started /, "Ran ");
}

/** Same words counted once each, the most common first; ties keep first-seen order. */
export function countedOf(lines: readonly string[]): CountedWords[] {
  const counts = new Map<string, number>();
  for (const words of lines) counts.set(words, (counts.get(words) ?? 0) + 1);
  return [...counts].map(([words, count]) => ({ words, count })).sort((one, other) => other.count - one.count);
}

/** A skipped tool line in plain words, e.g. "Skipped while you were away: Bash git mv a b" -> "a git command". */
export function skippedWordsOf(line: string): string {
  const lead = line.startsWith(SKIPPED_LEAD) ? line : `${SKIPPED_LEAD} ${line}`;
  return plainWordsOf(lead).slice(SKIPPED_LEAD.length).trim().split("\n")[0].replace(/^a (?=[aeiou])/i, "an ");
}

/** The pulse's own clock line: it logs itself every time, so it's left out of what the crew did. */
const isPulseItself = (words: string) => /^Started crew:pulse\.?$/.test(words.trim());

/** Skipped lines grouped by kind, most first: "git commands ×4", "edits to 3 files", "new files ×2"; a lone line keeps its own words. */
export function skippedGroupsOf(lines: readonly string[]): CountedWords[] {
  const groups = new Map<string, string[]>();
  for (const words of lines) {
    const command = /^an? (\S+) command$/.exec(words);
    const kind = command ? `${command[1]} commands` : words.startsWith("an edit to ") ? "edits" : words.startsWith("a new file, ") ? "new files" : words.startsWith("reading ") ? "files read" : words;
    groups.set(kind, [...(groups.get(kind) ?? []), words]);
  }
  return [...groups]
    .map(([kind, members]) => {
      if (members.length === 1) return { words: members[0], count: 1 };
      return { words: kind === "edits" ? `edits to ${members.length} files` : `${kind} ×${members.length}`, count: members.length };
    })
    .sort((one, other) => other.count - one.count);
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** The home strip's one line and the detail sheet's groups, for the newest pulse. */
export function pulseGlanceOf(pulse: Pulse | undefined, needYou = 0): PulseGlance {
  const waiting = needYou > 0 ? [`${needYou} need${needYou === 1 ? "s" : ""} you`] : [];
  if (pulse === undefined) return { line: ["No pulse yet", ...waiting].join(" · "), flagged: needYou > 0, needYou, crew: [], skipped: [] };
  const crew = countedOf(pulse.crew.filter((words) => !isPulseItself(words)).map(crewGroupOf));
  const lessons = crew.find((group) => group.words === "Studied")?.count ?? 0;
  const builds = crew.filter((group) => group.words.startsWith("Built in ")).reduce((sum, group) => sum + group.count, 0);
  const problem = pulse.checks.find((check) => check.problem);
  const pieces = [
    ...(lessons > 0 ? [plural(lessons, "lesson")] : []),
    ...(builds > 0 ? [plural(builds, "build")] : []),
    ...waiting,
    problem === undefined ? "Mac OK" : `Mac: ${problem.words}`,
  ];
  return { line: pieces.join(" · "), flagged: problem !== undefined || needYou > 0, needYou, crew, skipped: skippedGroupsOf((pulse.skipped ?? []).map(skippedWordsOf)) };
}

export function pulseWordsOf(pulse: Pulse): string {
  return pulse.checks.map((check) => check.words).join(" · ");
}

async function main(): Promise<void> {
  const now = hubFrozenAt() ?? new Date();
  // Loaded here, not at the top: phone-reads imports this file for /api/pulse.
  const { phoneLedgerOf } = await import("./phone-reads");
  const pulse = takePulse({
    now,
    chatsFolder: chatsFolderOf(hubDatabasePath()),
    run: runCommand,
    commitsToday: () =>
      phoneLedgerOf({ ...deskNow(), now })
        .filter((row) => (row.commitsToday ?? 0) > 0)
        .map((row) => ({ project: row.project, count: row.commitsToday ?? 0 })),
  });
  const problems = pulse.checks.filter((check) => check.problem);
  console.log(`${pulse.at} ${problems.length > 0 ? "flagged" : "ok"}: ${pulseWordsOf(pulse)}`);
  console.log(syncLogsToNotion(dirname(hubDatabasePath())));
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((problem: unknown) => {
    console.error(problem instanceof Error ? problem.message : String(problem));
    process.exitCode = 1;
  });
}

/** The phone alert for a new pulse: what the crew started and what got skipped, short enough for a lock screen. */
export function pulsePushOf(pulse: Pulse): { title: string; body: string; house: string } {
  const skipped = pulse.skipped ?? [];
  const problems = pulse.checks.filter((check) => check.problem).length;
  const title = skipped.length > 0 ? `Crew update: ${skipped.length} skipped` : problems > 0 ? "Crew update: check the Mac" : "Crew update";
  const crew = countedOf(pulse.crew.filter((words) => !isPulseItself(words)).map(crewGroupOf)).map((group) => (group.count > 1 ? `${group.words} ×${group.count}` : group.words));
  const lines = [crew.length === 0 ? "The crew didn't start anything." : crew.slice(0, 2).join(" · "), ...skipped.slice(0, 1).map(skippedWordsOf)];
  return { title, body: lines.join("\n").slice(0, 240), house: "" };
}
