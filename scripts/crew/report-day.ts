// Report day: once per check window, after its finalize-by day, the crew
// clock runs this. The judge check when it's due, then vs now for every
// member (stamped with the window), the office round (report cards and
// folders), then the conference: saved where the classroom reads it, and one
// short push to the owner's phone that opens the classroom.
//   npm run crew:report-day [-- --school <crew-school folder>]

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
import { askClaude, calendarIn, lastClosedWindowOn, localDayOf } from "./role-check";
import { SCHOOL_FOLDER, crewMembersIn } from "./school";
import { compareThenVsNow, latestJudgeCheckIn, type CompareWorld } from "./then-vs-now";

const AGENTS_FOLDER = join(homedir(), ".claude", "agents");
/** The judge is rechecked on every 3rd window, so a drifting judge is caught without paying for it every month. */
export const JUDGE_CHECK_EVERY_WINDOWS = 3;

/** Its house is the reserved classroom name: the phone opens Home's classroom on it, never a chat. */
export const reportPushOf = (): PushPayload => ({ title: "Report cards are in", body: "Tap to open the classroom.", house: CLASSROOM_HOUSE });

export type ReportDayWorld = { office: OfficeWorld; compare: CompareWorld; push: (payload: PushPayload) => Promise<void> };

export function judgeCheckDueOn(schoolFolder: string, windowId: string): boolean {
  const number = Number(/^window-(\d+)$/.exec(windowId)?.[1] ?? 0);
  return latestJudgeCheckIn(schoolFolder) === null || number % JUDGE_CHECK_EVERY_WINDOWS === 0;
}

/** Runs report day for the newest closed window: the log lines it ends with. */
export async function runReportDay(world: ReportDayWorld): Promise<string[]> {
  const { schoolFolder, now } = world.office;
  const calendar = calendarIn(schoolFolder);
  const window = calendar === null ? null : lastClosedWindowOn(calendar, localDayOf(now.toISOString()));
  if (window === null) return ["No check window has closed yet: no report day."];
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
  lines.push(...fileRecords(world.office));
  saveConference(schoolFolder, { window: window.id, at: now.toISOString(), text: conferenceOf(world.office) });
  await world.push(reportPushOf());
  lines.push("Conference saved and sent to the phone.");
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
  });
  for (const line of lines) console.log(line);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((problem: unknown) => {
    console.error(problem instanceof Error ? problem.message : String(problem));
    process.exitCode = 1;
  });
}
