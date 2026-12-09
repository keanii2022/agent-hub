import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boardTool, stepsTool, tickTool, type PlanToolHub } from "../../mcp/plan-tools";
import { tickedPlan } from "../../mcp/tick-plan";

const BAKERY_PLAN = `# Bakery

## Steps

- [x] **Step 1: Oven**
  - **Status:** done
- [ ] **Step 2: Dough**
  - **Status:** current
- [ ] **Step 3: Shop sign**
  - **Status:** not started

## Later (not now)

- [ ] **Step 9: Second shop**
  - **Status:** not started
`;

const KITE_PLAN = `# Kites

### 1. Frame
**Status:** done

### 2. Tail
**Status:** done
`;

const temporaryFolders: string[] = [];

function plansFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-plan-tools-"));
  temporaryFolders.push(folder);
  mkdirSync(join(folder, "bakery"));
  writeFileSync(join(folder, "bakery", "PLAN.md"), BAKERY_PLAN);
  mkdirSync(join(folder, "kites", "docs"), { recursive: true });
  writeFileSync(join(folder, "kites", "docs", "PLAN.md"), KITE_PLAN);
  mkdirSync(join(folder, "notebook"));
  mkdirSync(join(folder, "private"));
  writeFileSync(join(folder, "private", "PLAN.md"), BAKERY_PLAN);
  return folder;
}

function hubOn(folder: string): PlanToolHub {
  return { plans: () => ({ plansFolder: folder, hubFolder: folder }) };
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("board", () => {
  it("shows every project's progress and current step, finding plans in docs/ too, and never a private folder", () => {
    const answer = boardTool.call(hubOn(plansFolder()));
    expect(answer).toEqual({
      text: ["bakery: 1/3 · next: 2. Dough", "kites: DONE", "notebook: no plan yet"].join("\n"),
      refused: false,
    });
  });

  it("says when the hub was told about no plans folder and shows only its own plan", () => {
    const folder = plansFolder();
    const answer = boardTool.call({ plans: () => ({ plansFolder: null, hubFolder: join(folder, "bakery") }) });
    expect(answer.text).toMatch(/^Only this hub's own plan is on the board\./);
    expect(answer.text).toContain("agent-hub: 1/3 · next: 2. Dough");
  });
});

describe("steps", () => {
  it("lists one project's steps, matched loosely by name, and leaves out the Later list", () => {
    expect(stepsTool.call(hubOn(plansFolder()), { project: "bak" })).toEqual({
      text: ["bakery (1/3)", "[x] 1. Oven", "[>] 2. Dough", "[ ] 3. Shop sign"].join("\n"),
      refused: false,
    });
  });

  it("names the projects it knows when asked for one it doesn't", () => {
    const answer = stepsTool.call(hubOn(plansFolder()), { project: "boats" });
    expect(answer.refused).toBe(true);
    expect(answer.text).toContain("Projects: bakery, kites, notebook.");
  });
});

describe("tick", () => {
  it("ticks a step done and hands current to the next open step, changing nothing else", () => {
    const folder = plansFolder();
    const answer = tickTool.call(hubOn(folder), { project: "bakery", step: "2" });
    expect(answer).toEqual({
      text: "bakery step 2 (Dough) marked done. The board and the whiteboard show it on their next refresh.",
      refused: false,
    });
    expect(readFileSync(join(folder, "bakery", "PLAN.md"), "utf8")).toBe(
      BAKERY_PLAN.replace("- [ ] **Step 2: Dough**\n  - **Status:** current", "- [x] **Step 2: Dough**\n  - **Status:** done").replace(
        "- [ ] **Step 3: Shop sign**\n  - **Status:** not started",
        "- [ ] **Step 3: Shop sign**\n  - **Status:** current",
      ),
    );
    expect(readdirSync(join(folder, "bakery"))).toEqual(["PLAN.md"]);
  });

  it("puts a step back with undo, and a later current step goes back to not started", () => {
    const folder = plansFolder();
    tickTool.call(hubOn(folder), { project: "bakery", step: "2" });
    const answer = tickTool.call(hubOn(folder), { project: "bakery", step: 2, undo: true });
    expect(answer.text).toBe("bakery step 2 (Dough) marked back to pending. The board and the whiteboard show it on their next refresh.");
    // build-board's word for it, hyphen and all.
    expect(readFileSync(join(folder, "bakery", "PLAN.md"), "utf8")).toBe(
      BAKERY_PLAN.replace("Shop sign**\n  - **Status:** not started", "Shop sign**\n  - **Status:** not-started"),
    );
  });

  it("ticks a plan kept in docs/, written as numbered headings", () => {
    const folder = plansFolder();
    tickTool.call(hubOn(folder), { project: "kites", step: "2", undo: true });
    expect(readFileSync(join(folder, "kites", "docs", "PLAN.md"), "utf8")).toBe(KITE_PLAN.replace(/done\n$/, "current\n"));
  });

  it("refuses an unknown project, an unknown step, a Later idea and a project with no plan, writing nothing", () => {
    const folder = plansFolder();
    const hub = hubOn(folder);
    const answers = [
      tickTool.call(hub, { project: "boats", step: "1" }),
      tickTool.call(hub, { project: "bakery", step: "7" }),
      tickTool.call(hub, { project: "bakery", step: "9" }),
      tickTool.call(hub, { project: "notebook", step: "1" }),
    ];
    expect(answers.map((answer) => answer.refused)).toEqual([true, true, true, true]);
    expect(answers[1].text).toBe('bakery has no step "7". Steps: 1, 2, 3.');
    expect(readFileSync(join(folder, "bakery", "PLAN.md"), "utf8")).toBe(BAKERY_PLAN);
    expect(readdirSync(join(folder, "notebook"))).toEqual([]);
  });

  it("never follows a PLAN.md that is a link", () => {
    const folder = plansFolder();
    const elsewhere = join(folder, "private", "PLAN.md");
    mkdirSync(join(folder, "linked"));
    symlinkSync(elsewhere, join(folder, "linked", "PLAN.md"));
    const answer = tickTool.call(hubOn(folder), { project: "linked", step: "2" });
    expect(answer.refused).toBe(true);
    expect(readFileSync(elsewhere, "utf8")).toBe(BAKERY_PLAN);
  });
});

describe("tick, refusing what it can't do exactly", () => {
  it("takes only a project's exact name, so a loose one never ticks the wrong plan", () => {
    const folder = plansFolder();
    mkdirSync(join(folder, "bakehouse"));
    writeFileSync(join(folder, "bakehouse", "PLAN.md"), BAKERY_PLAN);
    const loose = tickTool.call(hubOn(folder), { project: "bak", step: "2" });
    const oneLooseMatch = tickTool.call(hubOn(folder), { project: "kit", step: "2" });
    expect(loose.refused).toBe(true);
    expect(oneLooseMatch.refused).toBe(true);
    expect(tickTool.call(hubOn(folder), { project: "BAKERY", step: "2" }).refused).toBe(false);
    expect(readFileSync(join(folder, "bakehouse", "PLAN.md"), "utf8")).toBe(BAKERY_PLAN);
    expect(readFileSync(join(folder, "kites", "docs", "PLAN.md"), "utf8")).toBe(KITE_PLAN);
  });

  it("refuses a tick that would change nothing, and never says it was marked", () => {
    const folder = plansFolder();
    // Its status says done in words the tick can't rewrite, so undo would leave the file as it is.
    const plan = "# Notes\n\n### 1. Frame\n\nStatus: done\n";
    mkdirSync(join(folder, "notes"));
    writeFileSync(join(folder, "notes", "PLAN.md"), plan);
    const answer = tickTool.call(hubOn(folder), { project: "notes", step: "1", undo: true });
    expect(answer).toEqual({ text: "Step 1 of notes couldn't be marked in its plan, so nothing was changed.", refused: true });
    expect(readFileSync(join(folder, "notes", "PLAN.md"), "utf8")).toBe(plan);
  });

  it("keeps the plan's own permissions", () => {
    const folder = plansFolder();
    const path = join(folder, "bakery", "PLAN.md");
    chmodSync(path, 0o640);
    tickTool.call(hubOn(folder), { project: "bakery", step: "2" });
    expect(statSync(path).mode & 0o777).toBe(0o640);
  });

  it("never writes through a project folder that leads outside the plans folder", () => {
    const folder = plansFolder();
    const outside = mkdtempSync(join(tmpdir(), "agent-hub-outside-"));
    temporaryFolders.push(outside);
    writeFileSync(join(outside, "PLAN.md"), BAKERY_PLAN);
    symlinkSync(outside, join(folder, "bakery", "docs"));
    rmSync(join(folder, "bakery", "PLAN.md"));
    const answer = tickTool.call(hubOn(folder), { project: "bakery", step: "2" });
    expect(answer.refused).toBe(true);
    expect(readFileSync(join(outside, "PLAN.md"), "utf8")).toBe(BAKERY_PLAN);
  });
});

describe("tickedPlan", () => {
  it("only takes a step's own status line, right under its head, never a note further down", () => {
    const plan = [
      "### 1. Login",
      "**Status:** current",
      "",
      "- Status code: 404 when signed out",
      "### 2. Logout",
      "- Status code: 500",
      "**Status:** not started",
      "",
      "#### Notes",
      "Status: blocked",
      "",
    ].join("\n");
    expect(tickedPlan(plan, "1", "done")).toBe(
      plan.replace("**Status:** current", "**Status:** done").replace("**Status:** not started", "**Status:** current"),
    );
  });

  it("leaves a ticked box alone when it moves current on, as build-board does", () => {
    const plan = "- [x] **Step 1: A**\n- [ ] **Step 2: B**\n- [ ] **Step 3: C**\n";
    expect(tickedPlan(plan, "2", "done")).toBe("- [x] **Step 1: A**\n- [x] **Step 2: B**\n- [ ] **Step 3: C**\n");
    expect(tickedPlan(plan, "4", "done")).toBeNull();
  });
});
