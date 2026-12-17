// Report day: once per check window, after its finalize-by day, the crew
// clock runs this. The judge check when it's due, then vs now for every
// member (stamped with the window), the office round (report cards and
// folders), then the conference: saved where the classroom reads it, and one
// short push to the owner's phone that opens the classroom.
//   npm run crew:report-day [-- --school <crew-school folder>] [--force]

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hubDatabasePath } from "../../lib/hub";
import { CLASSROOM_HOUSE } from "../../lib/hub/street-file";
import { tokenFileOf, writePrivately } from "../hub/phone-api";
import { pushKeeperOf, type PushPayload } from "../hub/push";
import { crewFileOf } from "./goals";
import { conferenceOf, fileRecords, membersIn, runJudgeCheck, saveConference, type OfficeWorld } from "./office";
import { REPORT_DAY_FILE, askClaude, calendarIn, lastClosedWindowOn, localDayOf, reportedWindowIn, windowNumberOf, windowOf, type CheckWindow } from "./role-check";
import { writeFileAtomic } from "./safe-write.mjs";
import { SCHOOL_FOLDER, crewMembersIn } from "./school";
import { compareThenVsNow, latestJudgeCheckIn, type CompareWorld } from "./then-vs-now";

const AGENTS_FOLDER = join(homedir(), ".claude", "agents");
/** The judge is rechecked on every 3rd window, so a drifting judge is caught without paying for it every month. */
export const JUDGE_CHECK_EVERY_WINDOWS = 3;

/** Its house is the reserved classroom name: the phone opens Home's classroom on it, never a chat. */
export const reportPushOf = (): PushPayload => ({ title: "Report cards are in", body: "Tap to open the classroom.", house: CLASSROOM_HOUSE });

/** Mac off for longer than this many windows: the oldest are skipped (and said so), so one wake-up can't pay for months of then vs now. */
export const MOST_WINDOWS_CAUGHT_UP = 3;

export type ReportDayWorld = { office: OfficeWorld; compare: CompareWorld; push: (payload: PushPayload) => Promise<void>; force?: boolean };

export function judgeCheckDueOn(schoolFolder: string, windowId: string): boolean {
  return latestJudgeCheckIn(schoolFolder) === null || (windowNumberOf(windowId) ?? 0) % JUDGE_CHECK_EVERY_WINDOWS === 0;
}

function markReported(schoolFolder: string, window: CheckWindow, now: Date): void {
  writeFileAtomic(join(schoolFolder, REPORT_DAY_FILE), `${JSON.stringify({ window: window.id, at: now.toISOString() }, null, 2)}\n`);
}

/**
 * Report day for every closed window since the last one reported, oldest
 * first, with one push at the end: the log lines it ends with. A window
 * already reported is skipped unless `force`. The newest window is marked
 * done only after its push went out, so a crash anywhere means a retry.
 */
export async function runReportDay(world: ReportDayWorld): Promise<string[]> {
  const { schoolFolder, now } = world.office;
  const calendar = calendarIn(schoolFolder);
  const newest = calendar === null ? null : lastClosedWindowOn(calendar, localDayOf(now.toISOString()));
  if (calendar === null || newest === null) return ["No check window has closed yet: no report day."];
  const newestNumber = windowNumberOf(newest.id) as number;
  const reported = reportedWindowIn(schoolFolder);
  const lastReported = world.force ? newestNumber - 1 : (reported === null ? 0 : (windowNumberOf(reported) ?? 0));
  if (lastReported >= newestNumber) return [`Report day already done for ${newest.id}: nothing sent. Run with --force to redo it.`];
  const first = Math.max(lastReported + 1, newestNumber - MOST_WINDOWS_CAUGHT_UP + 1);
  const lines: string[] = [];
  if (first > lastReported + 1) lines.push(`Skipped report day for window-${lastReported + 1} through window-${first - 1}: the Mac was off too long to catch up.`);
  for (let number = first; number <= newestNumber; number++) {
    const window = windowOf(calendar, number);
    lines.push(...reportWindow(world, window));
    if (number < newestNumber) markReported(schoolFolder, window, now);
  }
  await world.push(reportPushOf());
  markReported(schoolFolder, newest, now);
  lines.push("Conference saved and sent to the phone.");
  return lines;
}

/** One window's judge check (when due), then vs now, records and conference. */
function reportWindow(world: ReportDayWorld, window: CheckWindow): string[] {
  const { schoolFolder, now } = world.office;
  const office = { ...world.office, closing: windowNumberOf(window.id) as number };
  const lines: string[] = [`Report day for ${window.id} (${window.start} to ${window.end}).`];
  // First, so this window's compares carry the fresh trust note.
  if (judgeCheckDueOn(schoolFolder, window.id)) {
    const check = runJudgeCheck(world.compare);
    lines.push(`Judge check: ${check.correct} of ${check.total}, ${check.trusted ? "trusted" : "not trusted yet"}.`);
  }
  for (const member of membersIn(schoolFolder)) {
    const result = compareThenVsNow(member, { ...world.compare, window: window.id });
    lines.push("skipped" in result ? `${member}: then vs now skipped, ${result.skipped}.` : `${member}: then vs now, ${result.record.winner}.`);
  }
  lines.push(...fileRecords(office));
  saveConference(schoolFolder, { window: window.id, at: now.toISOString(), text: conferenceOf(office) });
  return lines;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const at = args.indexOf("--school");
  const schoolFolder = at === -1 ? SCHOOL_FOLDER : resolve(args[at + 1]);
  const crew = crewMembersIn(AGENTS_FOLDER);
  const now = new Date();
  const agentFileOf = (name: string) => {
    const file = join(AGENTS_FOLDER, `${name}.md`);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  const found = (name: string) => crew.find((each) => each.name === name);
  // The same push keys the phone hub keeps; with no served name here, the same fallback subject it uses then.
  const pushes = pushKeeperOf({ folder: dirname(tokenFileOf(hubDatabasePath())), writePrivately, subject: "mailto:agent-hub@localhost.invalid" });
  const lines = await runReportDay({
    office: { schoolFolder, crewFile: crewFileOf(), now, roleOf: (name) => found(name)?.role ?? "crew member" },
    compare: {
      schoolFolder,
      now,
      agentFileOf,
      roleOf: (name) => {
        const member = found(name);
        return member === undefined ? "crew member" : `${member.role}. ${member.job}`;
      },
      ask: askClaude,
      coin: () => Math.random() < 0.5,
    },
    push: (payload) => pushes.sendToAll(payload),
    force: args.includes("--force"),
  });
  for (const line of lines) console.log(line);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((problem: unknown) => {
    console.error(problem instanceof Error ? problem.message : String(problem));
    process.exitCode = 1;
  });
}
