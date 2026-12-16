// One-off: until the crew hook read SubagentHandback reports, no crew run's
// USED or LESSON lines were ever filed. This replays recent finished crew
// transcripts through the hook's own reading (finalWordsOf) and filing
// (saveAfterTask), dated when each run ended. Only lines really in a transcript
// land. A run already filed (same member, same end time) is skipped, so a
// second run adds nothing.
//
//   node scripts/crew/backfill-after-task.mjs [--school <crew-school folder>] [--days 14] [--dry-run]

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { finalWordsOf } from "../hub/crew-hook.mjs";
import { afterTaskOf, saveAfterTask } from "./after-task.mjs";

const DAY_MS = 24 * 3600 * 1000;

function optionOf(name, fallback) {
  const at = process.argv.indexOf(name);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
}

const childrenOf = (folder) => {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
};

function metaOf(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8")) ?? {};
  } catch {
    return {};
  }
}

// Same rule as the hook: the repo, not the worktree.
function projectOf(transcript) {
  let cwd = "";
  for (const line of readFileSync(transcript, "utf8").split("\n")) {
    try {
      cwd = JSON.parse(line)?.cwd ?? "";
      if (cwd) break;
    } catch {}
  }
  if (!cwd) return null;
  const git = spawnSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", timeout: 3000 });
  const commonDir = git.status === 0 ? git.stdout.trim().replace(/\/+$/, "") : "";
  return commonDir !== "" ? basename(dirname(commonDir)) : basename(cwd);
}

const filedAt = (shelf) =>
  new Set(["used.jsonl", "jobs.jsonl"].flatMap((file) => {
    try {
      return readFileSync(join(shelf, file), "utf8").split("\n").flatMap((line) => {
        try {
          return [JSON.parse(line).at];
        } catch {
          return [];
        }
      });
    } catch {
      return [];
    }
  }));

const school = resolve(optionOf("--school", resolve(import.meta.dirname, "..", "..", "data", "crew-school")));
const since = Date.now() - Number(optionOf("--days", "14")) * DAY_MS;
const dryRun = process.argv.includes("--dry-run");
const projects = join(homedir(), ".claude", "projects");

const runs = [];
for (const project of childrenOf(projects)) {
  for (const session of childrenOf(join(projects, project))) {
    const subagents = join(projects, project, session, "subagents");
    for (const file of childrenOf(subagents).filter((name) => name.endsWith(".meta.json"))) {
      const transcript = join(subagents, file.replace(/\.meta\.json$/, ".jsonl"));
      const who = metaOf(join(subagents, file)).agentType;
      if (typeof who !== "string" || !existsSync(join(school, who)) || !existsSync(transcript)) continue;
      const ended = statSync(transcript).mtime;
      if (ended.getTime() >= since) runs.push({ who, transcript, ended });
    }
  }
}
runs.sort((a, b) => a.ended - b.ended);

const landed = {};
for (const { who, transcript, ended } of runs) {
  const words = finalWordsOf(transcript);
  const { used, lessons } = afterTaskOf(words);
  if (used.length + lessons.length === 0 || filedAt(join(school, who)).has(ended.toISOString())) continue;
  const count = { used: used.length, lessons: lessons.length };
  if (!dryRun) saveAfterTask(school, who, projectOf(transcript), words, ended);
  const tally = (landed[who] ??= { runs: 0, used: 0, lessons: 0 });
  tally.runs += 1;
  tally.used += count.used;
  tally.lessons += count.lessons;
}

console.log(`${dryRun ? "would file" : "filed"} from ${runs.length} crew runs in the last ${optionOf("--days", "14")} days into ${school}`);
for (const [who, tally] of Object.entries(landed).sort()) console.log(`  ${who}: ${tally.used} USED, ${tally.lessons} LESSON (${tally.runs} runs)`);
