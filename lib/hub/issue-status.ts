import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { jsonLinesOf } from "./capped-log";
import { issueLogFileOf, type IssueReport } from "./call-log";
import { fixModeReportsIn } from "./fix-chats";

// Problem reports get looked at (step 123). issues.jsonl stays the record of
// what the owner sent; each report's progress sits beside it in
// issue-status.json, keyed by an id made from the report's own time, so
// reports sent before this step still work. No entry means "new".

export type ReportStatus = "new" | "picked up" | "fixed" | "needs you";
export type ReportMark = { status: Exclude<ReportStatus, "new">; note: string; at: string; commit?: string };
export type ReportView = { id: string; at: string; text: string; screen: string; status: ReportStatus; note: string; markedAt?: string; commit?: string };

const NOTE_LETTERS_AT_MOST = 240;

export function issueStatusFileOf(dataFolder: string): string {
  return join(dataFolder, "issue-status.json");
}

export function reportIdOf(at: string): string {
  return `r${Date.parse(at).toString(36)}`;
}

export function reportMarksOf(dataFolder: string): Record<string, ReportMark> {
  try {
    const marks = JSON.parse(readFileSync(issueStatusFileOf(dataFolder), "utf8")) as unknown;
    return typeof marks === "object" && marks !== null && !Array.isArray(marks) ? (marks as Record<string, ReportMark>) : {};
  } catch {
    return {};
  }
}

/** Sets one report's status with a plain one-line note. */
export function markReport(dataFolder: string, id: string, status: ReportMark["status"], note: string, now: Date = new Date(), commit?: string): void {
  const file = issueStatusFileOf(dataFolder);
  const plainNote = note.replace(/\s+/g, " ").trim().slice(0, NOTE_LETTERS_AT_MOST);
  const marks = { ...reportMarksOf(dataFolder), [id]: { status, note: plainNote, at: now.toISOString(), ...(commit !== undefined && { commit }) } };
  mkdirSync(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.draft`;
  writeFileSync(draft, `${JSON.stringify(marks, null, 2)}\n`);
  renameSync(draft, file);
}

function rawReportsOf(dataFolder: string): IssueReport[] {
  return jsonLinesOf<IssueReport>(issueLogFileOf(dataFolder), new Date(0)).filter((report) => typeof report.text === "string");
}

/** Every report with where it stands, newest first. */
export function reportsOf(dataFolder: string): ReportView[] {
  const marks = reportMarksOf(dataFolder);
  return rawReportsOf(dataFolder)
    .map((report) => {
      const id = reportIdOf(report.at);
      const mark = marks[id];
      return {
        id,
        at: report.at,
        text: report.text,
        screen: report.screen,
        status: mark?.status ?? "new",
        note: mark?.note ?? "Waiting for the crew.",
        ...(mark !== undefined && { markedAt: mark.at }),
        ...(mark?.commit !== undefined && { commit: mark.commit }),
      } satisfies ReportView;
    })
    .sort((one, other) => other.at.localeCompare(one.at));
}

/** The report the crew clock should pick up next: the oldest one nobody has looked at. Fix mode's own reports are never the clock's. */
export function nextNewReportOf(dataFolder: string): ReportView | undefined {
  const inFixMode = fixModeReportsIn(dataFolder);
  return reportsOf(dataFolder)
    .filter((report) => report.status === "new" && !inFixMode.has(report.id))
    .at(-1);
}

/** The whole report, with the taps and call events from before it, for the run that fixes it. */
export function fullReportOf(dataFolder: string, id: string): IssueReport | undefined {
  return rawReportsOf(dataFolder).find((report) => reportIdOf(report.at) === id);
}

/** The phone alert when a report got fixed. */
export function fixedPushOf(report: ReportView): { title: string; body: string; house: string } {
  return { title: "Your report got fixed", body: `"${report.text.slice(0, 80)}": ${report.note}`.slice(0, 240), house: "" };
}
