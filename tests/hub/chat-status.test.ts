import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  funWordsOf,
  chatStatusOf,
  gitStateOf,
  gitWordsOf,
  listeningPortsOf,
  parallelLineOf,
  serverPortIn,
  statusLineOf,
  STATUS_KEPT_MS,
  workingCrewIn,
  workingFoldersOf,
  type CommandRunner,
} from "../../scripts/hub/chat-status";
import { houseListOf } from "../../lib/hub/street-file";

// Step 60b: the chat's status strip comes from git and lsof, read by plain parsing.

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const HOUSE = "/Users/someone/Projects/kite-shop";
const PLAN = { done: 3, total: 6, current: { number: "4", name: "Checkout" }, next: [{ number: "5", name: "Emails" }] };

/** A runner that answers git and both lsof calls from fixed text, and counts its calls. */
function fakeRunner(answers: { git?: string | null; listening?: string; cwd?: string }) {
  const calls: string[] = [];
  const run: CommandRunner = (program, args) => {
    calls.push(`${program} ${args.join(" ")}`);
    if (program === "git") return answers.git ?? null;
    return args.includes("cwd") ? (answers.cwd ?? "") : (answers.listening ?? "");
  };
  return { run, calls };
}

describe("git's state for the strip", () => {
  it("reads pushed, ahead, changed files and a branch with no upstream", () => {
    expect(gitWordsOf(gitStateOf("## main...origin/main\n"))).toBe("pushed");
    expect(gitWordsOf(gitStateOf("## main...origin/main [ahead 2]\n"))).toBe("2 to push");
    expect(gitWordsOf(gitStateOf("## main...origin/main [ahead 1, behind 3]\n M a.ts\n"))).toBe("1 changed · 1 to push");
    expect(gitWordsOf(gitStateOf("## main...origin/main [behind 3]\n M a.ts\n?? b.ts\n"))).toBe("2 changed");
    expect(gitWordsOf(gitStateOf("## step-4\n"))).toBe("not pushed yet");
  });

  it("says no git outside a repo", () => {
    expect(gitStateOf("")).toBeNull();
    expect(gitWordsOf(gitStateOf(""))).toBe("no git");
  });
});

describe("a server running from the house", () => {
  const listening = "p101\nf23\nn*:3000\np101\nf24\nn[::1]:3000\np202\nf9\nn127.0.0.1:5173\np303\nf4\nn*:8080\n";
  const cwd = `p101\nfcwd\nn${HOUSE}/web\np202\nfcwd\nn${HOUSE}-old\np303\nfcwd\nn/Users/someone\n`;

  it("parses listening ports and working folders from lsof", () => {
    expect(listeningPortsOf(listening)).toEqual([
      { pid: 101, port: 3000 },
      { pid: 101, port: 3000 },
      { pid: 202, port: 5173 },
      { pid: 303, port: 8080 },
    ]);
    expect(workingFoldersOf(cwd).get(202)).toBe(`${HOUSE}-old`);
  });

  it("counts only a process inside the folder, not one in a folder that merely starts the same", () => {
    const { run, calls } = fakeRunner({ listening, cwd });
    expect(serverPortIn(HOUSE, run)).toBe(3000);
    expect(calls[1]).toBe("lsof -a -d cwd -p 101,202,303 -Fpn");
    expect(serverPortIn(HOUSE, fakeRunner({ listening, cwd: cwd.replace(`${HOUSE}/web`, "/tmp") }).run)).toBeNull();
    expect(serverPortIn(HOUSE, fakeRunner({}).run)).toBeNull();
  });
});

describe("the status line", () => {
  it("is one compact line: step, git, server", () => {
    expect(statusLineOf(PLAN, "pushed", 3000)).toBe("Step 4 · pushed · server :3000 up");
    expect(statusLineOf({ ...PLAN, current: null }, "2 to push", null)).toBe("Step 5 · 2 to push · no server");
    expect(statusLineOf({ ...PLAN, done: 6 }, "pushed", null)).toBe("all steps done · pushed · no server");
    expect(statusLineOf(null, "no git", null)).toBe("no git · no server");
  });

  it("is kept a while so the chat's asking stays cheap, and worked out again when the chat moves on or it ages", () => {
    const chatsFolder = mkdtempSync(join(tmpdir(), "agent-hub-status-"));
    folders.push(chatsFolder);
    const place = { chatsFolder, project: "kite-shop", folder: HOUSE };
    const first = fakeRunner({ git: "## main...origin/main [ahead 1]\n", listening: "p1\nn*:4000\n", cwd: `p1\nn${HOUSE}\n` });
    expect(chatStatusOf(place, PLAN, "true|4", { now: 1000, run: first.run })).toBe("Step 4 · 1 to push · server :4000 up");

    const later = fakeRunner({ git: "## main...origin/main\n" });
    expect(chatStatusOf(place, PLAN, "true|4", { now: 1000 + STATUS_KEPT_MS - 1, run: later.run })).toBe("Step 4 · 1 to push · server :4000 up");
    expect(later.calls).toEqual([]);
    expect(chatStatusOf(place, PLAN, "false|5", { now: 2000 + STATUS_KEPT_MS - 1, run: later.run })).toBe("Step 4 · pushed · no server");
    expect(later.calls[0]).toBe("git status --porcelain=v1 -b");
    const aged = fakeRunner({ git: "## main...origin/main\n M x\n" });
    expect(chatStatusOf(place, PLAN, "false|5", { now: 2000 + 3 * STATUS_KEPT_MS, run: aged.run })).toBe("Step 4 · 1 changed · no server");
  });
});

describe("the strip during a Parallel run (step 60d)", () => {
  it("counts every crew copy at work in the house, by its folder, worktrees inside it included", () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-hub-crew-"));
    folders.push(folder);
    const crewFile = join(folder, "crew.json");
    const run = (id: string, fields: Record<string, unknown>) => ({ id, who: "hexx", started: 1765000000, ended: null, status: "working", ...fields });
    writeFileSync(
      crewFile,
      JSON.stringify({
        updated: 1765000100,
        open: {
          a: run("a", { cwd: HOUSE, project: "kite-shop" }),
          b: run("b", { cwd: `${HOUSE}/.claude/worktrees/agent-b`, project: "agent-b" }),
          c: run("c", { cwd: HOUSE, project: "kite-shop", who: "c" }),
          d: run("d", { cwd: HOUSE, status: "stuck" }),
          e: run("e", { cwd: "/Users/someone/Projects/other", project: "other" }),
        },
        agents: {},
      }),
    );
    const houses = houseListOf([{ project: "kite-shop", folder: HOUSE }]);
    expect(workingCrewIn(crewFile, "kite-shop", houses)).toBe(3);
    expect(workingCrewIn(crewFile, "other", houses)).toBe(1);
    expect(workingCrewIn(join(folder, "missing.json"), "kite-shop", houses)).toBe(0);
    expect(workingCrewIn(null, "kite-shop", houses)).toBe(0);
    expect(parallelLineOf(3)).toBe("parallel · 3 working");
  });
});

describe("the fun numbers in the strip", () => {
  const noon = (day: string) => Date.parse(`${day}T12:00:00`);
  it("counts saves today, the streak, the project's day and all saves", () => {
    const log = ["2026-12-12", "2026-12-12", "2026-12-11", "2026-12-10", "2026-12-01"].join("\n");
    expect(funWordsOf(log, noon("2026-12-12"))).toBe("2 saves today · 3-day streak · day 12 · 5 saves total");
  });
  it("keeps a streak running to yesterday and leaves out what is zero or one", () => {
    expect(funWordsOf("2026-12-11\n2026-12-10", noon("2026-12-12"))).toBe("2-day streak · day 3 · 2 saves total");
    expect(funWordsOf("2026-12-01", noon("2026-12-12"))).toBe("day 12 · 1 save total");
    expect(funWordsOf("", noon("2026-12-12"))).toBe("");
  });
});
