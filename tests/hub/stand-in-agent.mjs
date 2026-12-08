// An invented stand-in agent for the run button tests (step 24). It calls no
// AI and reads no key: it reports one line through the hub's own MCP server
// (step 23), the way a real agent would, and ends.
//
//   node stand-in-agent.mjs <project> [<file to wait for>]
//
// With a file named, it waits for that file to appear before reporting, so a
// test can hold a run open for as long as it needs.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";

const [project, holdUntil] = process.argv.slice(2);
const REPO = join(import.meta.dirname, "..", "..");

while (holdUntil !== undefined && !existsSync(holdUntil)) await wait(50);

const server = spawn(
  process.execPath,
  [
    "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "--disable-warning=ExperimentalWarning",
    "--import",
    "./scripts/hub/find-typescript.ts",
    "mcp/server.ts",
  ],
  { cwd: REPO, stdio: ["pipe", "pipe", "inherit"] },
);

const report = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "report",
    arguments: { project, agent: "stand-in", what: `The stand-in woke up in ${process.cwd()} and reported in.`, status: "done", request: "wake-up", step: "wake" },
  },
};

const replies = createInterface({ input: server.stdout });
replies.once("line", (line) => {
  console.log(line);
  server.stdin.end();
  process.exitCode = JSON.parse(line).result?.isError ? 1 : 0;
});
server.stdin.write(`${JSON.stringify(report)}\n`);
