import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { daysOf, doneMeansIn, numberedBoxStepsOf, projectCardOf, sessionFolderNameOf, whereLineOf } from "../../scripts/hub/project-card";

const HEADING_PLAN = `# Kite Shop

Goal: a stranger buys a kite on a phone in under a minute.

## Steps

### 1. Shop page
- **Status:** done
- **Done when:** the page loads.

### 2. Cart
- **Status:** done

### 3. Checkout
- **Status:** current
- **Goal:** pay with one tap.

### 4. Receipts
- **Status:** pending

### 5. Gift cards

### 6. Reviews
- **Status:** pending

## Later

### 7. Kite club
- **Status:** pending
`;

const BOX_PLAN = `# Pager — PLAN

## Steps

- [x] 1.1 Scaffold — git init, package.json
- [x] 1.2 Core code — Claude call, Slack post
- [ ] 2.5 (code built, not live yet) Notion: make the token and connect it
- [ ] 2.13 README + wrap-up

\`\`\`
- [ ] 9.9 Not a step, inside code
\`\`\`

Done means, for the build chat
- [x] Screen fixes
`;

function git(folder: string, args: string[], date?: string): void {
  const dated = date === undefined ? {} : { GIT_AUTHOR_DATE: `${date}T12:00:00`, GIT_COMMITTER_DATE: `${date}T12:00:00` };
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: folder, stdio: "ignore", env: { ...process.env, ...dated } });
}

function commitOn(folder: string, date: string, subject: string): void {
  writeFileSync(join(folder, "log.txt"), `${date} ${subject}\n`, { flag: "a" });
  git(folder, ["add", "-A"]);
  git(folder, ["commit", "-q", "-m", subject], date);
}

function sessionsIn(claudeHome: string, folder: string, count: number): void {
  const sessions = join(claudeHome, "projects", sessionFolderNameOf(folder));
  mkdirSync(sessions, { recursive: true });
  for (let index = 0; index < count; index += 1) writeFileSync(join(sessions, `session-${index}.jsonl`), "{}\n");
}

describe("where a project is at", () => {
  it("reads a plan of numbered headings with Status lines", async () => {
    const root = mkdtempSync(join(tmpdir(), "project-card-"));
    const folder = join(root, "kite.shop");
    const claudeHome = join(root, "claude");
    mkdirSync(folder);
    writeFileSync(join(folder, "PLAN.md"), HEADING_PLAN);
    git(folder, ["init", "-q"]);
    commitOn(folder, "2026-12-01", "Step 1: shop page");
    commitOn(folder, "2026-12-01", "Step 1: fix the title");
    commitOn(folder, "2026-12-05", "Step 2: cart");
    sessionsIn(claudeHome, folder, 3);
    sessionsIn(claudeHome, join(folder, ".claude", "worktrees", "step-3"), 2);
    // Another project whose folder name starts the same is not this one.
    sessionsIn(claudeHome, `${folder}-old`, 4);
    writeFileSync(join(claudeHome, "projects", sessionFolderNameOf(folder), "notes.txt"), "not a session");

    const card = await projectCardOf("kite.shop", folder, { claudeHome, now: new Date(2026, 11, 10, 9) });

    expect(card).toEqual({
      project: "kite.shop",
      where: "Building step 3, Checkout.",
      lastBuilt: { words: "Step 2: cart", at: expect.stringMatching(/^2026-12-05T12:00:00/) },
      left: [
        { number: "3", name: "Checkout", state: "current" },
        { number: "4", name: "Receipts", state: "not yet" },
        { number: "5", name: "Gift cards", state: "not yet" },
      ],
      steps: { done: 2, total: 6 },
      days: { building: 10, active: 2, since: "2026-12-01" },
      sessions: 5,
      doneMeans: "a stranger buys a kite on a phone in under a minute.",
    });
  });

  it("reads a plan of numbered boxes, and takes done from CLAUDE.md when the plan has none", async () => {
    const root = mkdtempSync(join(tmpdir(), "project-card-"));
    const folder = join(root, "pager");
    mkdirSync(folder);
    writeFileSync(join(folder, "PLAN.md"), BOX_PLAN);
    writeFileSync(join(folder, "CLAUDE.md"), "# Pager\n\n## Definition of done\n\nA recruiter's mail reaches **Slack** in five minutes,\nwith the Mac off.\n\n## Rules\n- short\n");
    mkdirSync(join(root, "claude", "projects"), { recursive: true });

    const card = await projectCardOf("pager", folder, { claudeHome: join(root, "claude") });

    expect(card.steps).toEqual({ done: 2, total: 4 });
    expect(card.left?.map((step) => `${step.number} ${step.name}`)).toEqual(["2.5 Notion", "2.13 README + wrap-up"]);
    expect(card.where).toBe("Between steps. Next up is step 2.5, Notion.");
    expect(card.doneMeans).toBe("A recruiter's mail reaches Slack in five minutes, with the Mac off.");
    // Not a git repo, and Claude Code never opened it: missing, not zero days.
    expect(card.lastBuilt).toBeNull();
    expect(card.days).toBeNull();
    expect(card.sessions).toBe(0);
  });

  it("shows every piece as missing for a folder with nothing in it", async () => {
    const root = mkdtempSync(join(tmpdir(), "project-card-"));
    const card = await projectCardOf("empty", root, { claudeHome: join(root, "no-claude-here") });
    expect(card).toEqual({ project: "empty", where: null, lastBuilt: null, left: null, steps: null, days: null, sessions: null, doneMeans: null });
  });
});

describe("the card's pieces", () => {
  const step = (number: string, state: "done" | "current" | "waiting" | "not yet") => ({ number, name: `Step ${number}`, state });

  it("says where the plan stands in one line", () => {
    expect(whereLineOf([])).toBeNull();
    expect(whereLineOf([step("1", "done"), step("2", "done")])).toBe("All 2 steps are done.");
    expect(whereLineOf([step("1", "done"), step("2", "current"), step("3", "current"), step("4", "current")])).toBe("Building steps 2, 3 and 4.");
    expect(whereLineOf([step("1", "waiting"), step("2", "not yet")])).toBe("Waiting on you: step 1, Step 1.");
  });

  it("counts building days from the first commit and active days by date", () => {
    expect(daysOf(["2026-12-03", "2026-12-01", "2026-12-03", ""], "2026-12-03")).toEqual({ building: 3, active: 2, since: "2026-12-01" });
    expect(daysOf([""], "2026-12-03")).toBeNull();
  });

  it("finds what done means only where the owner wrote it for the whole project", () => {
    expect(doneMeansIn("# A\n\n## Steps\n\n### 1. One\n- **Status:** done\n- **Done when:** it runs.\n")).toBeNull();
    expect(doneMeansIn("# A\n\n## First playable (the test that matters)\n\nMove, grab, build.\n\n## Steps\n")).toBe("Move, grab, build.");
    expect(doneMeansIn("# A\n**MVP:** one plot, solo.\n")).toBe("one plot, solo.");
    expect(doneMeansIn("```\nGoal: inside code\n```\n")).toBeNull();
    expect(doneMeansIn(`Goal: ${"long ".repeat(100)}`)?.length).toBeLessThanOrEqual(280);
  });

  it("reads numbered boxes, skipping code and the Later list", () => {
    expect(numberedBoxStepsOf("- [x] Step 4: Ship it\n- [ ] 5. Tell people\n## Later\n- [ ] 6 Kite club\n")).toEqual([
      { number: "4", name: "Ship it", state: "done" },
      { number: "5", name: "Tell people", state: "not yet" },
    ]);
  });
});
