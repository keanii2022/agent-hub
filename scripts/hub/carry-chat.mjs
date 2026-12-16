// Carries one reply that `npm run hub:chat -- send` started: runs claude in the
// house's folder with no shell, its stream going to the hub's own chat notes,
// then writes the reply's end there. Started detached, so the send returns at
// once. claude gets a process group of its own, so a timeout or the owner
// pressing Stop stops everything it started. When the reply ends by itself,
// it posts the notice it was handed (step 60), unless the owner stopped it.
// When handed a hub log (step 113), it adds how the run ended to it.

import { spawn } from "node:child_process";
import { saveAfterTask } from "../crew/after-task.mjs";
import { appendFileSync, closeSync, fstatSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";

const { runId, folder, command, streamFile, logFile, doneFile, timeoutMs, notice, hubLog, crewShelf } = JSON.parse(process.argv[2]);
const startedMs = Date.now();
/** Same cap as lib/hub/capped-log.ts: past it the log keeps its newer half. */
const HUB_LOG_MAX_BYTES = 4 * 1024 * 1024;
const ERROR_LETTERS_AT_MOST = 300;

let stopped;
let ended = false;

function writeEnd(exitCode) {
  if (ended) return;
  ended = true;
  // Logged before the end is written, so whoever sees the end also finds the log line.
  logRunEnd(exitCode);
  fileAfterTask(exitCode);
  // Written whole, then moved into place, so a reader never sees half of it.
  const draft = `${doneFile}.draft`;
  writeFileSync(draft, JSON.stringify({ runId, finishedAt: new Date().toISOString(), exitCode, ...(stopped && { stopped }) }));
  renameSync(draft, doneFile);
  if (Array.isArray(notice) && stopped !== "owner") {
    const notifier = spawn(notice[0], notice.slice(1), { detached: true, stdio: "ignore" });
    notifier.on("error", () => {});
    notifier.unref();
  }
}

function tailOf(file, bytes) {
  try {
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
  } catch {
    return "";
  }
}

/** claude's closing "result" line: its cost, and whether it ended in an error. */
function resultOf() {
  const lines = tailOf(streamFile, 64 * 1024).split("\n").reverse();
  for (const line of lines) {
    if (!line.includes('"type":"result"')) continue;
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  }
  return null;
}

/** The value after `flag` in claude's command, or null. */
function flagOf(flag) {
  const at = command.indexOf(flag);
  return at === -1 || typeof command[at + 1] !== "string" ? null : command[at + 1];
}

/**
 * claude's total_cost_usd counts the whole session, so a resumed run reports
 * everything before it too. The run's own cost is the rise since the session's
 * last logged total. Lines from before sessions were logged carry only
 * costUsd (that same total), so the last one for this project and job stands in.
 */
function runCostOf(sessionCostUsd) {
  const resumed = flagOf("--resume");
  if (resumed === null) return sessionCostUsd;
  let before = null;
  let older = null;
  for (const line of tailOf(hubLog.file, 1024 * 1024).split("\n")) {
    if (!line.includes('"run_finished"')) continue;
    try {
      const entry = JSON.parse(line);
      if (entry.sessionId === resumed && typeof entry.sessionCostUsd === "number") before = Math.max(before ?? 0, entry.sessionCostUsd);
      else if (entry.sessionId === undefined && entry.project === hubLog.project && entry.job === hubLog.job && typeof entry.costUsd === "number") older = entry.costUsd;
    } catch {
      // A torn line is skipped.
    }
  }
  const last = before ?? (older !== null && older <= sessionCostUsd ? older : null);
  return last === null ? sessionCostUsd : Math.max(0, sessionCostUsd - last);
}

function logRunEnd(exitCode) {
  if (typeof hubLog?.file !== "string") return;
  try {
    const result = resultOf();
    const failed = exitCode !== 0 || result?.is_error === true;
    const outcome = stopped === "owner" ? "stopped" : stopped === "timeout" ? "timed_out" : failed ? "failed" : "ok";
    const lastLogLine = tailOf(logFile, 4096).trim().split("\n").pop() ?? "";
    const error = outcome !== "failed" ? "" : result?.is_error === true && typeof result.result === "string" ? result.result : lastLogLine || `exit ${exitCode}`;
    const sessionId = flagOf("--resume") ?? flagOf("--session-id");
    const entry = {
      at: new Date().toISOString(),
      kind: "run_finished",
      project: hubLog.project,
      job: hubLog.job,
      runId,
      outcome,
      exitCode,
      durationMs: Date.now() - startedMs,
      ...(typeof result?.total_cost_usd === "number" && { costUsd: runCostOf(result.total_cost_usd), sessionCostUsd: result.total_cost_usd }),
      ...(sessionId !== null && { sessionId }),
      ...(error !== "" && { error: error.slice(0, ERROR_LETTERS_AT_MOST) }),
    };
    appendFileSync(hubLog.file, `${JSON.stringify(entry)}\n`);
    if (statSync(hubLog.file).size <= HUB_LOG_MAX_BYTES) return;
    const text = readFileSync(hubLog.file, "utf8");
    const fresh = `${hubLog.file}.fresh`;
    writeFileSync(fresh, text.slice(text.indexOf("\n", text.length / 2) + 1));
    renameSync(fresh, hubLog.file);
  } catch {
    // A log that can't be written must not stop the reply's end.
  }
}

/** Keani's training loop: the USED and LESSON lines a finished reply closes with go on the member's shelf. */
function fileAfterTask(exitCode) {
  if (typeof crewShelf?.folder !== "string" || stopped !== undefined || exitCode !== 0) return;
  try {
    const result = resultOf();
    if (result?.is_error !== true && typeof result?.result === "string") saveAfterTask(crewShelf.folder, crewShelf.agent, crewShelf.project, result.result);
  } catch {
    // Filing a lesson must not stop the reply's end.
  }
}

const stream = openSync(streamFile, "w");
const log = openSync(logFile, "w");
const claude = spawn(command[0], command.slice(1), { cwd: folder, detached: true, stdio: ["ignore", stream, log] });

function stop(why) {
  stopped = why;
  try {
    process.kill(-claude.pid, "SIGTERM");
  } catch {
    // Already gone.
  }
}

const timer = setTimeout(() => stop("timeout"), timeoutMs);
process.on("SIGTERM", () => stop("owner"));
claude.on("error", () => {
  clearTimeout(timer);
  writeEnd(null);
});
claude.on("exit", (code) => {
  clearTimeout(timer);
  writeEnd(code);
});
