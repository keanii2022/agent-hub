// Who on the crew is working. Claude Code's SubagentStart/SubagentStop hooks
// run `node crew-hook.mjs start|stop` with the hook's JSON on stdin, and this
// keeps the crew file (data/crew.json, or HUB_CREW_FILE). Ported from
// build-board's crew-hook.py with the same rules and the same file, so
// lib/feed/translators/build-board-crew.ts reads it unchanged. Plain Node with
// no loader and no dependencies: it runs on every subagent start in every
// session, so it has to be quick.
//
// The file:
//   open     {agent_id: run}           agents running right now (several Hexx copies can run at once)
//   agents   {who: {history: [run]}}   finished runs, newest first
//   updated  seconds since 1970 of the last write
//   run = {id, who, task, project, cwd, started, ended, status, reason, meta, transcript}
//
// What the hooks send (Claude Code 2.1.304): SubagentStart has agent_id,
// agent_type, cwd, transcript_path; SubagentStop adds agent_transcript_path and
// no success field. A stopped agent (TaskStop, or the user interrupting it)
// sends no SubagentStop at all, so every write also sweeps the open runs.

import { spawnSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { saveAfterTask } from "../crew/after-task.mjs";
import { readJsonKeepingBad, withFileLock, writeFileAtomic } from "../crew/safe-write.mjs";

export const STUCK_AFTER_SECONDS = 15 * 60;
// Open, silent this long, and no transcript saying why: the session died with it running.
export const LOST_AFTER_SECONDS = 3 * 3600;
const HISTORY = 8;
// A hand-back report can carry a whole diff (46 KB seen), plus its tool_result after it.
const TAIL_BYTES = 262144;

/** data/crew.json in this hub's folder, or HUB_CREW_FILE; null when that is set empty (crew list off). */
export function crewFileOf(environment = process.env) {
  const chosen = environment.HUB_CREW_FILE;
  if (chosen === undefined) return resolve(import.meta.dirname, "..", "..", "data", "crew.json");
  return chosen.trim() === "" ? null : chosen.trim();
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

// Built-in agents (Explore, Plan, general-purpose...) have no file there.
function isCrew(who) {
  if (typeof who !== "string" || who === "" || who.includes("/")) return false;
  return existsSync(join(homedir(), ".claude", "agents", `${who}.md`));
}

function agentFiles(transcriptPath, agentId) {
  const session = transcriptPath.endsWith(".jsonl") ? transcriptPath.slice(0, -".jsonl".length) : transcriptPath;
  const base = join(session, "subagents", `agent-${agentId}`);
  return { meta: `${base}.meta.json`, transcript: `${base}.jsonl` };
}

function readMeta(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8")) ?? {};
  } catch {
    return {};
  }
}

// The repo, not the worktree: the git common dir's parent.
function projectOf(cwd) {
  try {
    const git = spawnSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
      timeout: 3000,
    });
    const commonDir = git.status === 0 ? git.stdout.trim().replace(/\/+$/, "") : "";
    if (commonDir !== "") return basename(dirname(commonDir));
  } catch {}
  return basename(resolve(cwd || "/")) || "?";
}

// The transcript's user/assistant lines, newest first (attachments and the like are skipped), read from the tail.
function turnsFromTail(path) {
  let lines;
  try {
    const fd = openSync(path, "r");
    try {
      const size = fstatSync(fd).size;
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, size - length);
      lines = buffer.toString("utf8").split("\n");
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
  const turns = [];
  for (const line of lines.reverse()) {
    try {
      const turn = JSON.parse(line);
      if (turn?.type === "user" || turn?.type === "assistant") turns.push(turn);
    } catch {}
  }
  return turns;
}

function lastTurn(path) {
  return turnsFromTail(path)[0] ?? null;
}

const partsOf = (turn) => {
  const content = turn.message?.content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : [];
};

const wordsOfPart = (part) => {
  if (part?.type === "text" && typeof part.text === "string") return part.text;
  if (part?.type === "tool_use" && part.name === "SubagentHandback" && typeof part.input?.message === "string") return part.input.message;
  return "";
};

const isToolResult = (turn) => partsOf(turn).length > 0 && partsOf(turn).every((part) => part?.type === "tool_result");

/**
 * The words of the agent's closing reply, where its USED and LESSON lines are:
 * its text, or the SubagentHandback report crew agents end with. A hand-back is
 * followed by its tool_result turn, and one reply is split across several lines
 * (one per content block), so this walks back to the closing reply and keeps
 * every line of that same message.
 */
export function finalWordsOf(path) {
  const turns = turnsFromTail(path);
  let at = 0;
  while (at < turns.length && turns[at].type === "user" && isToolResult(turns[at])) at += 1;
  const closing = turns[at];
  if (closing?.type !== "assistant") return "";
  const messageId = closing.message?.id;
  const reply = [];
  for (const turn of turns.slice(at)) {
    if (turn.type !== "assistant" || (turn !== closing && (messageId === undefined || turn.message?.id !== messageId))) break;
    reply.unshift(...partsOf(turn).map(wordsOfPart).filter((words) => words !== ""));
  }
  return reply.join("\n");
}

function interrupted(turn) {
  if (turn?.type !== "user") return false;
  const content = turn.message?.content;
  const text = typeof content === "string"
    ? content
    : (Array.isArray(content) ? content : []).map((part) => (typeof part?.text === "string" ? part.text : "")).join(" ");
  return text.includes("[Request interrupted");
}

// How an agent that stopped on its own went.
function outcome(transcript) {
  const turn = lastTurn(transcript);
  if (interrupted(turn)) return ["failed", "stopped"];
  if (turn?.type === "assistant" && turn.isApiErrorMessage) return ["failed", "api error"];
  return ["done", null];
}

function secondsQuiet(run, now) {
  try {
    return now - statSync(run.transcript).mtimeMs / 1000;
  } catch {
    return now - run.started;
  }
}

// Two agents starting in the same second used to lose or interleave each
// other's writes, so every change holds the shared lock and lands atomically.
function withLock(file, change) {
  return withFileLock(file, () => {
    const data = readCrewData(file);
    change(data);
    data.updated = nowSeconds();
    writeFileAtomic(file, JSON.stringify(data, null, 1));
    return data;
  });
}

// A corrupt crew file is kept as .bad-<time> before starting fresh, so run history is never wiped silently.
function readCrewData(file) {
  const read = readJsonKeepingBad(file, (value) => typeof value === "object" && value !== null && !Array.isArray(value));
  const data = /** @type {any} */ (read ?? {});
  if (typeof data.open !== "object" || data.open === null) data.open = {};
  if (typeof data.agents !== "object" || data.agents === null) data.agents = {};
  if (typeof data.filed !== "object" || data.filed === null || Array.isArray(data.filed)) data.filed = filedBeforeReceiptsOf(file, data);
  return data;
}

// Receipts start here: every run crew.json still has, plus every run id the crew's USED lines already
// name, is filed as real. Old wins whose runs were trimmed from history keep counting, so no level drops.
function filedBeforeReceiptsOf(file, data) {
  const filed = {};
  const runs = [...Object.values(data.open), ...Object.values(data.agents).flatMap((agent) => (Array.isArray(agent?.history) ? agent.history : []))];
  for (const run of runs) if (typeof run?.id === "string" && typeof run.who === "string") filed[run.id] = run.who;
  const school = join(dirname(file), "crew-school");
  if (!existsSync(school)) return filed;
  for (const member of readdirSync(school)) {
    const used = join(school, member, "used.jsonl");
    if (!existsSync(used)) continue;
    for (const text of readFileSync(used, "utf8").split("\n")) {
      try {
        const run = JSON.parse(text)?.run;
        if (typeof run === "string" && run !== "" && !(run in filed)) filed[run] = member;
      } catch {
        // A cut-off line names no run.
      }
    }
  }
  return filed;
}

function close(data, agentId, status, reason = null) {
  const run = data.open[agentId];
  if (!run) return;
  delete data.open[agentId];
  Object.assign(run, { status, reason, ended: nowSeconds() });
  data.filed[run.id] = run.who;
  const agent = (data.agents[run.who] ??= {});
  agent.history = [run, ...(Array.isArray(agent.history) ? agent.history : [])].slice(0, HISTORY);
}

// Closes runs that ended without a SubagentStop and fills in late task names.
function sweep(data) {
  const now = Date.now() / 1000;
  for (const [agentId, run] of Object.entries(data.open)) {
    if (!run.task && run.meta) run.task = readMeta(run.meta).description ?? "";
    const transcript = run.transcript ?? "";
    if (interrupted(lastTurn(transcript))) close(data, agentId, "failed", "stopped");
    else if (readMeta(run.meta ?? "").finished) close(data, agentId, ...outcome(transcript));
    else if (secondsQuiet(run, now) > LOST_AFTER_SECONDS) close(data, agentId, "failed", "lost");
  }
}

function onStart(file, payload) {
  const who = payload.agent_type;
  const agentId = payload.agent_id;
  if (!isCrew(who) || typeof agentId !== "string" || agentId === "") return;
  const cwd = typeof payload.cwd === "string" ? payload.cwd : "";
  const { meta, transcript } = agentFiles(String(payload.transcript_path ?? ""), agentId);
  const project = projectOf(cwd);
  withLock(file, (data) => {
    data.open[agentId] = {
      id: agentId,
      who,
      // meta.json may not exist yet; the sweep fills the task in later.
      task: readMeta(meta).description ?? "",
      project,
      cwd,
      started: nowSeconds(),
      status: "working",
      meta,
      transcript,
    };
    sweep(data);
  });
}

function onStop(file, payload) {
  if (!isCrew(payload.agent_type)) return;
  let project = null;
  let task = null;
  withLock(file, (data) => {
    const run = data.open[payload.agent_id];
    if (run) {
      if (!run.task) run.task = readMeta(run.meta).description ?? "";
      project = run.project ?? null;
      task = run.task || null;
      close(data, payload.agent_id, ...outcome(payload.agent_transcript_path || run.transcript));
    }
    sweep(data);
  });
  fileAfterTask(file, payload.agent_type, project, payload.agent_transcript_path || "", payload.agent_id, task);
}

/** Keani's training loop: the USED and LESSON lines the agent closed with go on its shelf, beside the crew file. */
export function fileAfterTask(crewFile, who, project, transcriptPath, runId = null, task = null) {
  try {
    saveAfterTask(join(dirname(crewFile), "crew-school"), who, project, finalWordsOf(transcriptPath), new Date(), runId, task);
  } catch {}
}

/** The crew file, swept first when it exists (so stopped agents show), or an empty one. */
export function loadCrew(file) {
  if (existsSync(file)) return withLock(file, sweep);
  return { open: {}, agents: {} };
}

/** An open run is working, or stuck once its transcript has gone quiet. */
export function statusOf(run, now = Date.now() / 1000) {
  if (run.ended) return run.status;
  return secondsQuiet(run, now) > STUCK_AFTER_SECONDS ? "stuck" : "working";
}

/** {who: {status, runs: [open runs], last: newest finished run}} for every agent that has done anything. */
export function rosterOf(data, now = Date.now() / 1000) {
  const roster = {};
  for (const run of Object.values(data.open)) {
    (roster[run.who] ??= { runs: [] }).runs.push({ ...run, status: statusOf(run, now) });
  }
  for (const [who, agent] of Object.entries(data.agents)) {
    (roster[who] ??= { runs: [] }).last = agent.history?.[0] ?? null;
  }
  for (const agent of Object.values(roster)) {
    const live = agent.runs.map((run) => run.status);
    agent.status = live.length > 0 ? (live.includes("working") ? "working" : "stuck") : (agent.last?.status ?? "idle");
  }
  return roster;
}

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // A hook must never get in Claude's way: whatever goes wrong, exit 0.
  try {
    const handlers = { start: onStart, stop: onStop };
    const handler = handlers[process.argv[2]];
    const file = crewFileOf();
    if (handler && file) {
      const payload = JSON.parse(readStdin() || "{}");
      if (typeof payload === "object" && payload !== null) handler(file, payload);
    }
  } catch {}
  process.exit(0);
}
