// Sends the bots out: for one house, or "all", the crew writes a fresh letter
// for the house's mailbox. The step facts come from the plan; a cheap model
// writes the plain words from the plan and the project's latest commits.
// Frozen projects get a plan-only letter, with no crew run in their folder.
//
//   npm run hub:mail -- <project>|all

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { hubDatabasePath } from "../../lib/hub";
import { housePlanOf } from "../../lib/hub/plans-on-disk";
import { liveStreet } from "../../lib/hub/street-file";
import { mailFolderOf, markFetching, readLetter, writeLetter } from "../../lib/hub/mailboxes";
import { plansFolderFrom } from "../../lib/village/clipboard";
import { CREW_SYSTEM_PROMPT, crewBriefOf, crewWordsFrom, letterOf, planOnlyWords, type CrewWords } from "../../lib/village/mail";

const FROZEN_PROJECTS_VARIABLE = "HUB_FROZEN_PROJECTS";
const CREW_MODEL_VARIABLE = "HUB_MAIL_MODEL";
const COMMITS_READ = 15;
const README_LINES_READ = 25;
const CREW_TIMEOUT_MS = 3 * 60 * 1000;

// Always frozen, whatever the variable says; the variable only adds more.
const ALWAYS_FROZEN = ["data-operations"];

function frozenProjects(): Set<string> {
  const listed = (process.env[FROZEN_PROJECTS_VARIABLE] ?? "").split(",").map((name) => name.trim());
  return new Set([...ALWAYS_FROZEN, ...listed.filter((name) => name !== "")]);
}

function latestCommits(folder: string): string[] {
  try {
    return execFileSync("git", ["-C", folder, "log", `-${COMMITS_READ}`, "--format=%s"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split("\n")
      .filter((line) => line.trim() !== "");
  } catch {
    return [];
  }
}

function readmeStart(folder: string): string | null {
  const file = join(folder, "README.md");
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8").split("\n").slice(0, README_LINES_READ).join("\n");
}

// Übersicht runs commands without the owner's shell setup, so the usual install spot is tried when PATH has no claude.
function claudeProgram(): string {
  const installed = join(homedir(), ".local", "bin", "claude");
  return existsSync(installed) ? installed : "claude";
}

function askCrew(brief: string): CrewWords | null {
  try {
    const answer = execFileSync(
      claudeProgram(),
      [
        "-p",
        "--model",
        process.env[CREW_MODEL_VARIABLE] ?? "haiku",
        "--tools",
        "",
        "--strict-mcp-config",
        // No user settings, hooks or CLAUDE.md: the crew reads only the brief.
        "--setting-sources",
        "",
        "--no-session-persistence",
        "--system-prompt",
        CREW_SYSTEM_PROMPT,
      ],
      // Run from the hub's data folder, not the project's, so the project's own settings and hooks stay out of it.
      { input: brief, encoding: "utf8", cwd: mailFolderOf(hubDatabasePath()), timeout: CREW_TIMEOUT_MS, stdio: ["pipe", "pipe", "ignore"], maxBuffer: 1024 * 1024 },
    );
    return crewWordsFrom(answer);
  } catch {
    return null;
  }
}

function deliver(project: string): string {
  const { houses } = liveStreet();
  const house = houses.find((entry) => !("forSale" in entry) && entry.project === project);
  const folder = mailFolderOf(hubDatabasePath());
  if (house === undefined || "forSale" in house) {
    markFetching(folder, project, false);
    process.exitCode = 1;
    return `${project}: no such house`;
  }
  markFetching(folder, project, true);
  try {
    const plan = housePlanOf(house, { plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd(), houses });
    const before = readLetter(folder, project);
    if (plan === null) {
      // A plan that can't be found right now (a moved or unplugged folder) keeps the letter already there.
      if (before !== null) return `${project}: no plan found, kept the last letter`;
      writeLetter(folder, letterOf(project, [], { what: null, youCan: [], cantYet: [] }, new Date()));
      return `${project}: no plan, empty letter`;
    }
    const isFrozen = frozenProjects().has(project);
    const crew = isFrozen ? null : askCrew(crewBriefOf(project, plan.text, plan.steps, latestCommits(plan.folder), readmeStart(plan.folder)));
    // When the crew can't be reached, the last crew words stay, with the plan's facts brought up to date.
    const lastWords = !isFrozen && before !== null && before.what !== null ? { what: before.what, youCan: before.youCan, cantYet: before.cantYet } : null;
    writeLetter(folder, letterOf(project, plan.steps, crew ?? lastWords ?? planOnlyWords(plan.text), new Date()));
    return `${project}: ${crew !== null ? "letter from the crew" : lastWords !== null ? "crew unreachable, kept its last words" : "plan-only letter"}`;
  } finally {
    markFetching(folder, project, false);
  }
}

function main(): void {
  const wanted = process.argv[2];
  if (wanted === undefined || wanted.trim() === "") {
    console.error("Usage: npm run hub:mail -- <project>|all");
    process.exitCode = 1;
    return;
  }
  const projects =
    wanted === "all"
      ? liveStreet().houses.flatMap((house) => ("forSale" in house ? [] : [house.project]))
      : [wanted];
  // Every bot leaves at once, so each mailbox shows its bot out until its own letter lands.
  const folder = mailFolderOf(hubDatabasePath());
  for (const project of projects) markFetching(folder, project, true);
  projects.forEach((project, at) => {
    // Marked again as the queue moves, so a house still waiting doesn't look stale behind slow ones.
    for (const waiting of projects.slice(at)) markFetching(folder, waiting, true);
    try {
      console.log(deliver(project));
    } catch (error) {
      // One house going wrong doesn't stop the round for the rest.
      markFetching(folder, project, false);
      process.exitCode = 1;
      console.error(`${project}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}

main();
