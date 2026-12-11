// Carries one reply that `npm run hub:chat -- send` started: runs claude in the
// house's folder with no shell, its stream going to the hub's own chat notes,
// then writes the reply's end there. Started detached, so the send returns at
// once. claude gets a process group of its own, so a timeout or the owner
// pressing Stop stops everything it started. When the reply ends by itself,
// it posts the notice it was handed (step 60), unless the owner stopped it.

import { spawn } from "node:child_process";
import { openSync, renameSync, writeFileSync } from "node:fs";

const { runId, folder, command, streamFile, logFile, doneFile, timeoutMs, notice } = JSON.parse(process.argv[2]);

let stopped;
let ended = false;

function writeEnd(exitCode) {
  if (ended) return;
  ended = true;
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
