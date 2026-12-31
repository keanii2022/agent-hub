// Runs one of the crew clock's npm scripts and keeps how it ended (step 189).
// The clock's own process is long gone by then, so without this nobody knows
// whether a script finished or fell over. Everything the script says still goes
// to the clock's log; its last lines are kept beside its exit code.
//   node scripts/hub/carry-script.mjs '{"command":[...],"doneFile":"..."}'

import { spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";

const LETTERS_KEPT = 4000;
const { command, doneFile } = JSON.parse(process.argv[2]);
const startedAt = new Date().toISOString();
let tail = "";

function write(end) {
  // Written whole, then moved into place, so a reader never sees half of it.
  const draft = `${doneFile}.${process.pid}.draft`;
  writeFileSync(draft, JSON.stringify({ pid: process.pid, startedAt, ...end }));
  renameSync(draft, doneFile);
}

write({});
const script = spawn(command[0], command.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
for (const [said, log] of [[script.stdout, process.stdout], [script.stderr, process.stderr]]) {
  said.setEncoding("utf8");
  said.on("data", (words) => {
    log.write(words);
    tail = (tail + words).slice(-LETTERS_KEPT);
  });
}
let isWritten = false;
function finish(exitCode) {
  if (isWritten) return;
  isWritten = true;
  write({ exitCode, finishedAt: new Date().toISOString(), tail });
}
script.on("error", () => finish(null));
script.on("close", (code) => finish(code));
// Something the script left running can hold its output open for hours; the script itself is over.
script.on("exit", (code) => setTimeout(() => (finish(code), process.exit()), 2000).unref());
