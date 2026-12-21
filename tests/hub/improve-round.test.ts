import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  IMPROVEMENTS_FILE,
  ROUND_NEEDS_OF_WINDOW,
  ensureRoundWorktree,
  isRoundRunning,
  roundArgsOf,
  roundPromptOf,
  roundRuleOf,
  roundWorktreeOf,
  roundableHouses,
  startRound,
  type GitRunner,
  frozenProjects,
} from "../../scripts/hub/improve-round";
import type { ChatDesk, ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { defaultChatRule } from "../../config/houses";

const DONE_PLAN = "# Plan\n\n### 1. Kites\n- **Status:** done\n\n### 2. Strings\n- **Status:** done\n";

let folders: string[] = [];
afterEach(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  folders = [];
});

function tempFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "improve-round-")));
  folders.push(folder);
  return folder;
}

/** A pretend git: knows which branches exist, makes a worktree's folder when asked, and records every call. */
function fakeGit(branches: string[] = ["main"]) {
  const calls: string[][] = [];
  const known = new Set(branches);
  const headOf = new Map<string, string>();
  const git: GitRunner = (args, cwd) => {
    calls.push([...args]);
    if (args[0] === "rev-parse" && args[1] === "--verify") {
      if (!known.has(args[3].replace("refs/heads/", ""))) throw new Error("no such branch");
      return "abc\n";
    }
    if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") {
      const head = headOf.get(cwd);
      if (head === undefined) throw new Error("not a worktree");
      return `${head}\n`;
    }
    if (args[0] === "worktree" && args[1] === "add") {
      const made = args[2] === "-b" ? { branch: args[3], path: args[4] } : { branch: args[3], path: args[2] };
      mkdirSync(made.path, { recursive: true });
      known.add(made.branch);
      headOf.set(made.path, made.branch);
      return "";
    }
    throw new Error(`unexpected git ${args.join(" ")} in ${cwd}`);
  };
  return { git, calls };
}

function deskWith(projects: Record<string, string | null>, environment: Record<string, string> = {}): { desk: ChatDesk; launched: ChatToLaunch[]; folderOf: (project: string) => string } {
  const root = tempFolder();
  const launched: ChatToLaunch[] = [];
  const street = Object.entries(projects).map(([project, plan]) => {
    const folder = join(root, "Projects", project);
    mkdirSync(folder, { recursive: true });
    if (plan !== null) writeFileSync(join(folder, "PLAN.md"), plan);
    return { project, folder };
  });
  const desk: ChatDesk = {
    street,
    houses: [],
    chatsFolder: join(root, "data", "chats"),
    claudeHome: join(root, "claude-home"),
    environment,
    launch: (chat) => {
      launched.push(chat);
      return 4242;
    },
    now: new Date(2026, 11, 14, 10),
  };
  return { desk, launched, folderOf: (project) => join(root, "Projects", project) };
}

describe("roundableHouses", () => {
  it("only picks houses whose whole plan is done, never frozen ones", () => {
    const { desk } = deskWith({
      "kite-shop": DONE_PLAN,
      garden: "# Plan\n\n### 1. Seeds\n- **Status:** done\n\n### 2. Water\n- **Status:** current\n",
      waiting: "# Plan\n\n### 1. Seeds\n- **Status:** done\n\n### 2. Water\n- **Status:** built, waiting on owner\n",
      "no-plan": null,
      "data-operations": DONE_PLAN,
      parked: DONE_PLAN,
    }, { HUB_FROZEN_PROJECTS: "parked" });
    expect(roundableHouses(desk)).toEqual(["kite-shop"]);
  });
});

describe("ensureRoundWorktree", () => {
  it("branches meta/<project>-next from main into the project's worktrees folder, and starts the log", () => {
    const folder = tempFolder();
    const { git, calls } = fakeGit(["main"]);
    const worktree = roundWorktreeOf(folder, "kite-shop");
    expect(ensureRoundWorktree(git, folder, "kite-shop")).toEqual({ worktree });
    expect(worktree).toBe(join(folder, ".claude", "worktrees", "meta-kite-shop-next"));
    expect(calls).toContainEqual(["worktree", "add", "-b", "meta/kite-shop-next", worktree, "main"]);
    expect(readFileSync(join(worktree, IMPROVEMENTS_FILE), "utf8")).toContain("# Improvements to kite-shop");
    // Never a checkout in the project's own folder.
    expect(calls.some((call) => call[0] === "checkout" || call[0] === "switch")).toBe(false);
  });

  it("reuses the branch and the worktree once they exist", () => {
    const folder = tempFolder();
    const { git, calls } = fakeGit(["master", "meta/kite-shop-next"]);
    const worktree = roundWorktreeOf(folder, "kite-shop");
    expect(ensureRoundWorktree(git, folder, "kite-shop")).toEqual({ worktree });
    expect(calls).toContainEqual(["worktree", "add", worktree, "meta/kite-shop-next"]);
    const before = calls.length;
    expect(ensureRoundWorktree(git, folder, "kite-shop")).toEqual({ worktree });
    expect(calls.slice(before).some((call) => call[0] === "worktree")).toBe(false);
  });

  it("refuses a folder that's in the way, and a project with no main", () => {
    const folder = tempFolder();
    mkdirSync(roundWorktreeOf(folder, "kite-shop"), { recursive: true });
    expect(ensureRoundWorktree(fakeGit().git, folder, "kite-shop")).toHaveProperty("reason");
    expect(ensureRoundWorktree(fakeGit([]).git, tempFolder(), "kite-shop")).toEqual({ reason: "kite-shop has no main branch to start meta/kite-shop-next from." });
  });
});

describe("a round's rule, words and prompt", () => {
  it("keeps the Parallel allowances but never pushes, merges or leaves its branch", () => {
    const rule = roundRuleOf(defaultChatRule);
    expect(rule.allowedTools).toEqual(expect.arrayContaining(["Task", "Bash(git commit:*)", "Bash(git worktree:*)"]));
    expect(rule.allowedTools).not.toContain("Bash(git merge:*)");
    expect(rule.allowedTools).not.toContain("Bash(git checkout:*)");
    expect(rule.disallowedTools).toEqual(expect.arrayContaining(["Bash(git push:*)", "Bash(git merge:*)", "Bash(git rebase:*)"]));
  });

  it("never waits on the owner: no permission tool, or only the unattended one it's given", () => {
    const args = roundArgsOf("go", "11111111-1111-1111-1111-111111111111", roundRuleOf(defaultChatRule));
    expect(args.join(" ")).not.toContain("permission-prompt-tool");
    const withTool = roundArgsOf("go", "11111111-1111-1111-1111-111111111111", roundRuleOf(defaultChatRule), undefined, "{}");
    expect(withTool).toEqual(expect.arrayContaining(["--mcp-config", "{}", "--permission-prompt-tool"]));
    expect(withTool.slice(-2)).toEqual(["--", "go"]);
    expect(args).not.toContain("--agent");
    expect(args.slice(-2)).toEqual(["--", "go"]);
  });

  it("asks for one full round and a dated entry in the log", () => {
    const prompt = roundPromptOf("kite-shop", "meta/kite-shop-next", "2026-12-14");
    for (const words of ["Build", "Break", "Fix", "cut", "Never push, merge", "Never ask for approval", "## 2026-12-14", IMPROVEMENTS_FILE]) expect(prompt).toContain(words);
  });
});

describe("startRound", () => {
  it("launches the round in the improvement worktree and remembers it", () => {
    const { desk, launched, folderOf } = deskWith({ "kite-shop": DONE_PLAN });
    const outcome = startRound(desk, "kite-shop", { git: fakeGit().git, carrierOf: () => "token" });
    const worktree = roundWorktreeOf(folderOf("kite-shop"), "kite-shop");
    expect(outcome).toEqual({ started: true, worktree });
    expect(launched).toHaveLength(1);
    expect(launched[0].folder).toBe(worktree);
    expect(launched[0].command.at(-1)).toContain("meta/kite-shop-next");
    expect(launched[0].notice).toBeNull();
    expect(existsSync(launched[0].doneFile)).toBe(false);
    // The fake pid isn't a real carrier, so the round reads as ended.
    expect(isRoundRunning(desk.chatsFolder, "kite-shop")).toBe(false);
  });

  it("never starts in a frozen project or one the hub has no folder for", () => {
    const { desk, launched } = deskWith({ "data-operations": DONE_PLAN });
    expect(startRound(desk, "data-operations", { git: fakeGit().git })).toEqual({ started: false, reason: "data-operations doesn't get improvement rounds." });
    expect(startRound(desk, "elsewhere", { git: fakeGit().git })).toEqual({ started: false, reason: "The hub doesn't know elsewhere's folder." });
    expect(launched).toEqual([]);
  });

  it("reports a worktree it couldn't make, and launches nothing", () => {
    const { desk, launched } = deskWith({ "kite-shop": DONE_PLAN });
    expect(startRound(desk, "kite-shop", { git: fakeGit([]).git })).toEqual({ started: false, reason: "kite-shop has no main branch to start meta/kite-shop-next from." });
    expect(launched).toEqual([]);
  });
  it("never starts while the account's weekly limit is resting, and waits when the window hasn't room for a long round", () => {
    const { desk, launched } = deskWith({ "kite-shop": DONE_PLAN });
    const data = join(desk.chatsFolder, "..");
    mkdirSync(desk.chatsFolder, { recursive: true });
    const hitAt = new Date(desk.now.getTime() - 10 * 60_000).toISOString();
    writeFileSync(join(data, "hub-log.jsonl"), `${JSON.stringify({ at: hitAt, kind: "run_finished", job: "clock parallel", outcome: "failed", error: "You've hit your weekly limit" })}\n`);
    expect(startRound(desk, "kite-shop", { git: fakeGit().git })).toMatchObject({ started: false, reason: expect.stringContaining("weekly usage limit") });
    writeFileSync(join(data, "hub-log.jsonl"), "");
    const resetsAt = desk.now.getTime() / 1000 + 3600;
    writeFileSync(join(desk.chatsFolder, "window-use.json"), JSON.stringify({ used: 0.6 - ROUND_NEEDS_OF_WINDOW + 0.05, resetsAt }));
    expect(startRound(desk, "kite-shop", { git: fakeGit().git })).toMatchObject({ started: false, reason: expect.stringContaining("runs long") });
    expect(launched).toEqual([]);
    writeFileSync(join(desk.chatsFolder, "window-use.json"), JSON.stringify({ used: 0.6 - ROUND_NEEDS_OF_WINDOW - 0.05, resetsAt }));
    expect(startRound(desk, "kite-shop", { git: fakeGit().git })).toMatchObject({ started: true });
  });
});

describe("projects the crew keeps its hands off", () => {
  it("never lets the crew build or round data-operations or learn-rag-temp, whatever the shell says", () => {
    const frozen = frozenProjects({});
    expect(frozen.has("data-operations")).toBe(true);
    expect(frozen.has("learn-rag-temp")).toBe(true);
    expect(frozenProjects({ HUB_FROZEN_PROJECTS: "boxcutter" }).has("learn-rag-temp")).toBe(true);
  });
});
