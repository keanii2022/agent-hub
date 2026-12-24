import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import { newlyDoneIn, projectLinesOf, type ProjectLinesInput } from "../../lib/hub/project-lines";
import { stepsOfPlan } from "../../lib/village/clipboard";
import { asyncCommandRunner } from "../../scripts/hub/chat-status";
import { finishedStepIn, finishedStepOf } from "../../scripts/hub/plan-history";

const planOf = (...states: string[]) => states.map((state, index) => `### ${index + 1}. Part ${index + 1}\n- **Status:** ${state}\n`).join("\n");
const linesOf = (text: string, rest: Partial<ProjectLinesInput> = {}) => projectLinesOf({ steps: stepsOfPlan(text), answering: null, doing: null, finished: null, ...rest });

describe("the three lines over a project's chat", () => {
  it("says the current step and who's on it, the one after, and the last one done", () => {
    const finished = { number: "1", name: "Part 1", at: "2026-12-22T10:00:00Z" };
    expect(linesOf(planOf("done", "current", "not started"), { answering: "Hexx", finished })).toEqual({
      now: { step: "2", name: "Part 2", who: "Hexx", words: "Hexx is on it." },
      next: { step: "3", name: "Part 3" },
      lastDone: { step: "1", name: "Part 1", at: "2026-12-22T10:00:00Z" },
    });
  });

  it("says nobody's on it only when nothing runs", () => {
    const text = planOf("done", "current");
    expect(linesOf(text)).toMatchObject({ now: { who: null, words: "Nobody's on it right now." }, next: null });
    expect(linesOf(text, { doing: "polishing a side copy" })).toMatchObject({ now: { who: null, words: "The crew is polishing a side copy." } });
  });

  it("falls back to the plan's own order, with no date, when history can't say", () => {
    expect(linesOf(planOf("done", "done", "current"))).toMatchObject({ lastDone: { step: "2", name: "Part 2", at: null } });
    expect(linesOf(planOf("current", "not started"))).toMatchObject({ lastDone: null });
  });

  it("says so when every step is done, and leaves Next out", () => {
    expect(linesOf(planOf("done", "done"))).toEqual({ now: { step: null, name: null, who: null, words: "Every step is done." }, next: null, lastDone: { step: "2", name: "Part 2", at: null } });
    expect(linesOf(planOf("done"), { answering: "Hexx" })).toMatchObject({ now: { words: "Every step is done. Hexx is on it." } });
  });

  it("has no lines without a plan", () => {
    expect(linesOf("")).toEqual({ none: true });
    expect(linesOf("# Just some notes\n")).toEqual({ none: true });
  });

  it("takes the first of two current steps, and the second comes next", () => {
    expect(linesOf(planOf("done", "current", "in progress", "not started"))).toMatchObject({ now: { step: "2" }, next: { step: "3" } });
  });

  it("starts at the first step not started when none is marked current, and says when one only waits on the owner", () => {
    expect(linesOf(planOf("done", "not started", "not started"))).toMatchObject({ now: { step: "2" }, next: { step: "3" } });
    expect(linesOf(planOf("done", "built, waiting on Keani"))).toMatchObject({ now: { step: "2", words: "Built, waiting on you." }, next: null });
  });

  it("reads boxes, letters in numbers, and steps set aside", () => {
    expect(linesOf("- [x] **Step 1: Store**\n- [ ] **Step 2b: Desk**\n- [ ] **Step 3: Mail**\n")).toMatchObject({ now: { step: "2b", name: "Desk" }, next: { step: "3" }, lastDone: { step: "1" } });
    expect(linesOf(planOf("done", "current", "dropped", "not started"))).toMatchObject({ next: { step: "4" } });
  });

  it("doesn't take a renamed or renumbered finished step for a new one", () => {
    const older = stepsOfPlan(planOf("done", "current"));
    expect(newlyDoneIn(stepsOfPlan(planOf("done", "done").replace("Part 1", "Renamed")), older).map((step) => step.number)).toEqual(["2"]);
    expect(newlyDoneIn(stepsOfPlan(planOf("done", "current").replace("### 1.", "### 9.")), older)).toEqual([]);
  });
});

describe("when the last step was finished", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  function project() {
    const folder = mkdtempSync(join(tmpdir(), "project-lines-"));
    folders.push(folder);
    const git = (args: string[], at = "2026-12-01T10:00:00Z") =>
      execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: folder, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
    const write = (text: string) => writeFileSync(join(folder, "PLAN.md"), text);
    const commit = (text: string, at: string) => {
      write(text);
      git(["add", "PLAN.md"]);
      git(["commit", "-m", "plan"], at);
    };
    const place = () => {
      const { plan } = projectPlanOf("test", folder);
      if (typeof plan === "string") throw new Error("no plan");
      return { folder, path: plan.path, steps: plan.steps };
    };
    return { folder, git, write, commit, place };
  }

  it("is the commit that marked it done, even with later commits and out of order", async () => {
    const { git, commit, place } = project();
    git(["init"]);
    commit(planOf("current", "not started", "done"), "2026-12-01T10:00:00Z");
    commit(planOf("done", "current", "done"), "2026-12-05T10:00:00Z");
    commit(`${planOf("done", "current", "done")}\nA note.\n`, "2026-12-09T10:00:00Z");
    const finished = await finishedStepIn(place());
    expect(finished).toMatchObject({ number: "1", name: "Part 1" });
    expect(Date.parse(finished?.at ?? "")).toBe(Date.parse("2026-12-05T10:00:00Z"));
  });

  it("has no date for a step ticked but not committed, a plan that began done, or a folder with no git", async () => {
    const { git, write, commit, place } = project();
    write(planOf("done", "current"));
    expect(await finishedStepIn(place())).toBeNull();
    git(["init"]);
    commit(planOf("done", "current"), "2026-12-01T10:00:00Z");
    expect(await finishedStepIn(place())).toBeNull();
    write(planOf("done", "done"));
    expect(await finishedStepIn(place())).toEqual({ number: "2", name: "Part 2", at: null });
  });

  it("asks git again only once the plan file changes", async () => {
    const { git, commit, place } = project();
    git(["init"]);
    commit(planOf("current", "not started"), "2026-12-01T10:00:00Z");
    commit(planOf("done", "current"), "2026-12-02T10:00:00Z");
    let runs = 0;
    const counting: typeof asyncCommandRunner = (...call) => {
      runs += 1;
      return asyncCommandRunner(...call);
    };
    expect(await finishedStepOf(place(), counting)).toMatchObject({ number: "1" });
    const firstRuns = runs;
    await finishedStepOf(place(), counting);
    expect(runs).toBe(firstRuns);
    const { path } = place();
    utimesSync(path, new Date(), new Date(statSync(path).mtimeMs + 5000));
    await finishedStepOf(place(), counting);
    expect(runs).toBeGreaterThan(firstRuns);
  });

  it("H3: only ever reads with git", async () => {
    const { git, commit, place } = project();
    git(["init"]);
    commit(planOf("current"), "2026-12-01T10:00:00Z");
    commit(planOf("done"), "2026-12-02T10:00:00Z");
    const asked: string[] = [];
    await finishedStepIn(place(), (program, args, folder) => {
      asked.push(args.find((arg) => !arg.startsWith("-")) ?? "");
      return asyncCommandRunner(program, args, folder);
    });
    expect([...new Set(asked)].sort()).toEqual(["cat-file", "log"]);
  });
});
