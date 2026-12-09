import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

describe("tickedPlan", () => {
  it("leaves a ticked box alone when it moves current on, as build-board does", () => {
    const plan = "- [x] **Step 1: A**\n- [ ] **Step 2: B**\n- [ ] **Step 3: C**\n";
    expect(tickedPlan(plan, "2", "done")).toBe("- [x] **Step 1: A**\n- [x] **Step 2: B**\n- [ ] **Step 3: C**\n");
    expect(tickedPlan(plan, "4", "done")).toBeNull();
  });
});
