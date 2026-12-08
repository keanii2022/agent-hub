// Watches one run that `npm run hub:run` started: starts the agent in its
// project's folder, waits for it to end, then writes the run's end into the
// hub's own runs folder. It writes nothing anywhere else, and never into the
// project. Started by run-house.ts, detached, so the press returns at once.

import { spawn } from "node:child_process";
import { openSync, renameSync, writeFileSync } from "node:fs";

const { runId, folder, command, doneFile, logFile } = JSON.parse(process.argv[2]);

function writeEnd(exitCode) {
  // Written whole, then moved into place, so a reader never sees half of it.
  const draft = `${doneFile}.draft`;
  writeFileSync(draft, JSON.stringify({ runId, finishedAt: new Date().toISOString(), exitCode }));
  renameSync(draft, doneFile);
}

const log = openSync(logFile, "w");
const agent = spawn(command[0], command.slice(1), { cwd: folder, stdio: ["ignore", log, log] });
agent.on("error", () => writeEnd(null));
agent.on("exit", (code) => writeEnd(code));
