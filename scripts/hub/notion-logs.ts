// Adds new hub log lines as rows in the owner's "Crew Log" Notion database, under the Agent Brain page (every project, not just the hub),
// one database tagged by concern (Clock, Runs, You, Education) so each has its
// own view. The Mac logs and the crew library stay the real copy; Notion is a
// window, only ever appended to. Runs after each pulse (every 2 hours).
// The database id and a per-source "sent up to" mark live in data/ (gitignored).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { libraryOf } from "../../lib/crew/library";

export type LogRow = {
  key: string;
  at: string;
  concern: "Clock" | "Runs" | "You" | "Education";
  what: string;
  agent?: string;
  project?: string;
  outcome?: "ok" | "failed" | "skipped" | "tap" | "said" | "used";
  cost?: number;
  minutes?: number;
  detail?: string;
};
export type SyncMarks = { sentUpTo: Partial<Record<LogRow["concern"], string>>; educationSent: string[] };

// Notion takes at most 100 pages per create call; a backlog drains over a few pulses.
const ROWS_PER_SYNC_AT_MOST = 80;
const TEXT_LETTERS_AT_MOST = 1800;
const NOTION_CREATE_TOOL = "mcp__claude_ai_Notion__notion-create-pages";
const SYNC_BUDGET_USD = "0.80";
const SYNC_TIMEOUT_MS = 8 * 60 * 1000;
const MARKS_FILE = "notion-log-marks.json";
/** The database's title in Notion, so the pulse line names what Keani sees there. */
export const LOG_DATABASE_NAME = "Crew Log";

type Raw = Record<string, unknown>;

function linesOf(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line.trim() !== "") : [];
}

function rawRowsOf(file: string): Raw[] {
  return linesOf(file).flatMap((line) => {
    try {
      return [JSON.parse(line) as Raw];
    } catch {
      return [];
    }
  });
}

const text = (value: unknown): string => (value === undefined || value === null ? "" : String(value)).slice(0, TEXT_LETTERS_AT_MOST);

export function clockRowsOf(dataFolder: string): LogRow[] {
  return linesOf(join(dataFolder, "crew-clock.log")).flatMap((line, index) => {
    const stamp = /^(\S+Z)\s+(.*)$/.exec(line);
    if (stamp === null) return [];
    let words = stamp[2];
    let outcome: LogRow["outcome"] | undefined;
    let project: string | undefined;
    try {
      const parsed = JSON.parse(stamp[2]) as { words?: string; outcome?: string; job?: { project?: string; script?: string } };
      words = parsed.words ?? words;
      outcome = parsed.outcome === "failed" ? "failed" : undefined;
      project = parsed.job?.project ?? parsed.job?.script;
    } catch {
      if (/sits this one out|skipp/i.test(words)) outcome = "skipped";
    }
    return [{ key: `clock:${stamp[1]}:${index}`, at: stamp[1], concern: "Clock" as const, what: text(words), outcome, project }];
  });
}

export function runRowsOf(dataFolder: string): LogRow[] {
  const finished = rawRowsOf(join(dataFolder, "hub-log.jsonl")).map((row): LogRow => ({
    key: `run:${text(row.runId)}:${text(row.at)}`,
    at: text(row.at),
    concern: "Runs",
    what: `${text(row.job)} finished`,
    project: text(row.project),
    outcome: row.outcome === "ok" ? "ok" : "failed",
    cost: typeof row.costUsd === "number" ? Math.round(row.costUsd * 100) / 100 : undefined,
    minutes: typeof row.durationMs === "number" ? Math.round(row.durationMs / 6000) / 10 : undefined,
    detail: typeof row.error === "string" ? text(row.error) : undefined,
  }));
  const blocked = rawRowsOf(join(dataFolder, "hub-events.jsonl"))
    .filter((row) => row.kind === "skipped" || row.kind === "failed")
    .map((row, index): LogRow => ({
      key: `event:${text(row.at)}:${index}`,
      at: text(row.at),
      concern: "Runs",
      what: plainWordsOf(text(row.words ?? row.kind)),
      project: text(row.project),
      outcome: row.kind === "failed" ? "failed" : "skipped",
    }));
  return [...finished, ...blocked];
}

const actionWords: Record<string, string> = { Write: "a new file", Edit: "an edit to", Bash: "a command", Read: "reading" };

export function plainWordsOf(line: string): string {
  const hubTool = /^(.*?:)\s*mcp__(.+?)__(\S+)/.exec(line);
  if (hubTool) return `${hubTool[1]} the ${hubTool[2].replace(/^claude_ai_/, "").replace(/_/g, " ")} tool "${hubTool[3].replace(/[-_]/g, " ")}"`;
  const match = /^(.*?:)\s*(Write|Edit|Bash|Read)\s+(.+)$/s.exec(line);
  if (!match) return line;
  const [, lead, tool, target] = match;
  if (tool === "Bash") {
    const program = target.replace(/^(cd \S+ && )/, "").split(/\s/)[0].split("/").pop();
    return `${lead} a ${program} command`;
  }
  const fileName = target.trim().split("/").pop();
  if (tool === "Write") return `${lead} a new file, ${fileName}`;
  if (tool === "Read") return `${lead} reading ${fileName}`;
  return `${lead} an edit to ${fileName}`;
}

export function ownerRowsOf(dataFolder: string): LogRow[] {
  return rawRowsOf(join(dataFolder, "owner-log.jsonl")).flatMap((row, index): LogRow[] => {
    if (row.kind === "tap") return [{ key: `tap:${text(row.at)}:${index}`, at: text(row.at), concern: "You", what: text(row.label ?? row.button), outcome: "tap", detail: text(row.screen) }];
    if (row.kind === "said") return [{ key: `said:${text(row.at)}:${index}`, at: text(row.at), concern: "You", what: text(row.text).slice(0, 120), outcome: "said", detail: `${text(row.where)}: ${text(row.text)}` }];
    return [];
  });
}

export function educationRowsOf(dataFolder: string): LogRow[] {
  return libraryOf(join(dataFolder, "crew-school")).flatMap((shelf) =>
    shelf.entries.map((entry): LogRow => {
      const topic = entry.text.split("\n").find((line) => line.trim() !== "")?.replace(/^#+\s*/, "") ?? "lesson";
      return {
        key: `edu:${shelf.agent}:${entry.date}:${topic}`,
        at: `${entry.date}T12:00:00.000Z`,
        concern: "Education",
        what: text(topic).slice(0, 120),
        agent: shelf.agent,
        detail: text(entry.text),
      };
    }),
  );
}

// Each agent appends {"at","lesson","how"} to crew-school/<agent>/used.jsonl when a lesson changes what it does.
export function usedRowsOf(dataFolder: string): LogRow[] {
  return libraryOf(join(dataFolder, "crew-school")).flatMap((shelf) =>
    rawRowsOf(join(dataFolder, "crew-school", shelf.agent, "used.jsonl")).map((row): LogRow => ({
      key: `used:${shelf.agent}:${text(row.at)}:${text(row.lesson)}`,
      at: text(row.at),
      concern: "Education",
      what: `Used: ${text(row.lesson)}`.slice(0, 120),
      outcome: "used",
      agent: shelf.agent,
      detail: text(row.how),
    })),
  );
}

export function marksOf(dataFolder: string): SyncMarks {
  try {
    const read = JSON.parse(readFileSync(join(dataFolder, MARKS_FILE), "utf8")) as Partial<SyncMarks>;
    return { sentUpTo: read.sentUpTo ?? {}, educationSent: read.educationSent ?? [] };
  } catch {
    return { sentUpTo: {}, educationSent: [] };
  }
}

/** Rows not sent yet, oldest first, capped. Timed logs go by time (they get trimmed, so line numbers shift); lessons go by key. */
export function unsentRowsOf(rows: readonly LogRow[], marks: SyncMarks): LogRow[] {
  const sentLessons = new Set(marks.educationSent);
  return rows
    .filter((row) => row.at !== "" && (row.concern === "Education" ? !sentLessons.has(row.key) : row.at > (marks.sentUpTo[row.concern] ?? "")))
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, ROWS_PER_SYNC_AT_MOST);
}

export function marksAfter(marks: SyncMarks, sent: readonly LogRow[]): SyncMarks {
  const sentUpTo = { ...marks.sentUpTo };
  for (const row of sent) if (row.concern !== "Education" && row.at > (sentUpTo[row.concern] ?? "")) sentUpTo[row.concern] = row.at;
  return { sentUpTo, educationSent: [...marks.educationSent, ...sent.filter((row) => row.concern === "Education").map((row) => row.key)] };
}

export function notionPropertiesOf(row: LogRow): Record<string, string | number> {
  const properties: Record<string, string | number> = {
    What: row.what || "(blank)",
    Concern: row.concern,
    "date:When:start": row.at,
    "date:When:is_datetime": 1,
    Key: row.key,
  };
  if (row.agent) properties.Agent = row.agent;
  if (row.project) properties.Project = row.project;
  if (row.outcome) properties.Outcome = row.outcome;
  if (row.cost !== undefined) properties.Cost = row.cost;
  if (row.minutes !== undefined) properties.Minutes = row.minutes;
  if (row.detail) properties.Detail = row.detail;
  return properties;
}

export function syncArgsOf(dataSourceId: string, rows: readonly LogRow[]): string[] {
  const pages = rows.map((row) => ({ properties: notionPropertiesOf(row) }));
  const prompt = [
    `Call ${NOTION_CREATE_TOOL} with parent {"data_source_id": "${dataSourceId}"} and exactly these pages, unchanged and in order (one call; split into calls of at most 100 if needed). Do nothing else, then reply DONE.`,
    JSON.stringify(pages),
  ].join("\n\n");
  return ["-p", prompt, "--model", "haiku", "--allowedTools", NOTION_CREATE_TOOL, "--max-turns", "6", "--max-budget-usd", SYNC_BUDGET_USD, "--output-format", "json"];
}

function dataSourceOf(dataFolder: string): string | null {
  try {
    return (JSON.parse(readFileSync(join(dataFolder, "crew-notion.json"), "utf8")) as { logDataSource?: string }).logDataSource ?? null;
  } catch {
    return null;
  }
}

/** Best effort: a failed sync never fails the pulse, and unsent rows wait for the next one. */
export function syncLogsToNotion(dataFolder: string): string {
  const dataSourceId = dataSourceOf(dataFolder);
  if (dataSourceId === null) return `${LOG_DATABASE_NAME}: no Notion database set`;
  const marks = marksOf(dataFolder);
  const rows = unsentRowsOf([...clockRowsOf(dataFolder), ...runRowsOf(dataFolder), ...ownerRowsOf(dataFolder), ...educationRowsOf(dataFolder), ...usedRowsOf(dataFolder)], marks);
  if (rows.length === 0) return `${LOG_DATABASE_NAME}: nothing new`;
  const ran = spawnSync("claude", syncArgsOf(dataSourceId, rows), { cwd: dataFolder, encoding: "utf8", timeout: SYNC_TIMEOUT_MS });
  if (ran.status !== 0 || !/DONE/.test(ran.stdout ?? "")) return `${LOG_DATABASE_NAME}: Notion not updated (${ran.error?.message ?? `exit ${ran.status}`})`;
  writeFileSync(join(dataFolder, MARKS_FILE), JSON.stringify(marksAfter(marks, rows), null, 2));
  return `${LOG_DATABASE_NAME}: ${rows.length} rows added`;
}
