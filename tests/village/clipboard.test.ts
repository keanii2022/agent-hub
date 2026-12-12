import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CANNOT_OPEN_FOLDER_WORDS,
  HUB_PLANS_FOLDER_VARIABLE,
  NO_PROJECTS_WORDS,
  THIS_HUB_ONLY_WORDS,
  clipboardBounds,
  clipboardOnTheDesk,
  drawClipboard,
  plansFolderFrom,
  progressOfPlan,
  stepsDoneWords,
  repeatedNumbersOf,
  stepsOfPlan,
  whiteboardLinesOf,
} from "../../lib/village/clipboard";
import { colourAt, createSurface, type ColourName } from "../../lib/village/engine";
import { drawVillage } from "../../lib/village/houses";
import { desk, isInsideRect, plazaStateAt, type Rect } from "../../lib/village/plaza";
import { KEYBOARD_KEYS_ACROSS } from "../../lib/village/plaza/sprites";

const boxesPlan = `# Stage 1 plan

**How to use this file**

- To tick a step: change its Status to \`done\`, tick its box, and mark the next step \`current\`.
- Statuses: \`not-started\`, \`current\`, \`done\`. Only one step is ever \`current\`.
- [x] Read the rules first.

---

- [x] **Step 1: Skeleton**
  - **Status:** done
  - **Goal:** Start the project.
  - [x] Pick a name.
  - [ ] Ask someone.

- [x] **Step 2: Feed format** (parts 3 and 4)
  - **Status:** done

- [ ] **Step 3: Hub store** (part 5)
  - **Status:** current
  - **Goal:** The hub's own record.

- [ ] **Step 4: \`Demo\` player**
  - **Status:** not-started

---

## Later (not now)

- **Real house:** a translator.
- [ ] More houses.
- [x] Sound.

## Calls to review

- **Step 2: how the feed looks.** One line each.
- [ ] **Step 3: where the record lives.** In a file.
`;

const headingsPlan = `# Garden plan

## Steps

### 1. Dig the beds

**Status:** done

### 2. Plant the beans

**Status:** done

- [x] Buy seeds.

### 3. Hub store

**Status:** current

### 4. Water butt

**Status:** not-started

## Later

### Ideas

### 5. A pond

Not decided.

## Calls to review

### 1. Which beans

Runner beans.
`;

describe("reading a plan written as tick boxes", () => {
  it("counts the steps, the done ones, and names the one being worked on", () => {
    expect(progressOfPlan(boxesPlan)).toEqual({
      total: 4,
      done: 2,
      steps: ["done", "done", "current", "not yet"],
      currentSteps: [{ number: "3", name: "Hub store" }],
    });
  });

  it("keeps a step's name in plain words: no stars, no backticks, nothing after the bold part", () => {
    expect(stepsOfPlan(boxesPlan).map((step) => step.name)).toEqual([
      "Skeleton",
      "Feed format",
      "Hub store",
      "Demo player",
    ]);
  });

  it("does not count other tick boxes: a to-do under a step, a Later list, a call to review", () => {
    const numbers = stepsOfPlan(boxesPlan).map((step) => step.number);
    expect(numbers).toEqual(["1", "2", "3", "4"]);
  });

  it("reads a plan of boxes with no status lines by its ticks alone", () => {
    const ticksOnly = "- [x] **Step 1: Dig**\n- [X] Step 2: Plant\n- [ ] **Step 3: Water**\n- [ ] Buy a hose\n";
    expect(progressOfPlan(ticksOnly)).toEqual({
      total: 3,
      done: 2,
      steps: ["done", "done", "not yet"],
      currentSteps: [],
    });
  });

  it("takes a ticked box as done even when its status line has not caught up", () => {
    const plan = "- [x] **Step 1: Dig**\n  - **Status:** current\n- [ ] **Step 2: Plant**\n  - **Status:** done\n";
    expect(progressOfPlan(plan)).toMatchObject({ total: 2, done: 2, currentSteps: [] });
  });

  it("names every step marked current, in the plan's order", () => {
    const plan = [
      "- [x] **Step 1: Dig**",
      "  - **Status:** done",
      "- [ ] **Step 2: Plant**",
      "  - **Status:** current",
      "- [ ] **Step 2.5: Net the beans**",
      "  - **Status:** current",
    ].join("\r\n");
    expect(progressOfPlan(plan)?.currentSteps).toEqual([
      { number: "2", name: "Plant" },
      { number: "2.5", name: "Net the beans" },
    ]);
  });

  it("leaves out steps taken off the plan, and reads \"in progress\" as being worked on now", () => {
    const plan = [
      "## 14. 3D globe",
      "**Status:** dropped — no 3D world for now",
      "## 16. Badge line",
      "**Status:** superseded",
      "## 18. Video moment",
      "**Status:** parked",
      "## 64. Client portal",
      "**Status:** done",
      "## 65. Free tools",
      "**Status:** in progress. Keani's words: go",
      "## 69. Starter kit",
      "**Status:** pending",
    ].join("\n");
    const progress = progressOfPlan(plan);
    expect(progress?.total).toBe(3);
    expect(progress?.done).toBe(1);
    expect(progress?.currentSteps).toEqual([{ number: "65", name: "Free tools" }]);
  });

  it("keeps built steps apart as waiting on the owner, never as the next job", () => {
    const plan = [
      "## 50. Phone",
      "**Status:** done",
      "## 51. Lock the box",
      "**Status:** built (2026-11-26), waiting on Keani's real-iPhone feel test",
      "## 70. Leads tab",
      "**Status:** built as the Leads tool on the Desk (Step 71), waiting on Keani's tap-through",
      "## 69. Starter kit",
      "**Status:** pending",
    ].join("\n");
    const progress = progressOfPlan(plan);
    expect(progress?.total).toBe(4);
    expect(progress?.steps).toEqual(["done", "waiting", "waiting", "not yet"]);
    expect(whiteboardLinesOf(plan)?.map((line) => line.number)).toEqual(["69"]);
  });

  it("counts an unmarked numbered heading as a step not yet done, reading a bold lead line or heading tail", () => {
    const plan = [
      "## 59. Live chat",
      "**Status:** done",
      "## 60. Port and launch",
      "**Built 2026-12-07, not pushed:** the site runs on Next.js.",
      "## 66. Crew review fixes (Keani 2026-12-04, built)",
      "## 67. The road from here (Keani 2026-12-04)",
      "Some notes.",
    ].join("\n");
    expect(stepsOfPlan(plan).map((step) => `${step.number}:${step.state}`)).toEqual([
      "59:done",
      "60:waiting",
      "66:waiting",
      "67:not yet",
    ]);
  });

  it("reads later and moved as taken off the plan", () => {
    const plan = ["## 1. A", "**Status:** later", "## 2. B", "**Status:** moved to the other plan", "## 3. C", "**Status:** pending"].join("\n");
    expect(stepsOfPlan(plan).map((step) => step.number)).toEqual(["3"]);
  });

  it("names a step number the plan uses twice", () => {
    const plan = ["## 65. Jack and Jacques", "Notes.", "## 65. Free tools", "**Status:** in progress", "## 66. Fixes", "**Status:** pending"].join("\n");
    expect(repeatedNumbersOf(stepsOfPlan(plan))).toEqual(["65"]);
    expect(progressOfPlan(plan)?.currentSteps).toEqual([{ number: "65", name: "Free tools" }]);
  });

  it("only takes the first status line under a step", () => {
    const plan = "- [ ] **Step 1: Dig**\n  - **Status:** not-started\n  - **Status:** done\n";
    expect(progressOfPlan(plan)).toMatchObject({ total: 1, done: 0 });
  });
});

describe("reading a plan written as numbered headings", () => {
  it("counts the steps, the done ones, and names the one being worked on", () => {
    expect(progressOfPlan(headingsPlan)).toEqual({
      total: 4,
      done: 2,
      steps: ["done", "done", "current", "not yet"],
      currentSteps: [{ number: "3", name: "Hub store" }],
    });
  });

  it("does not count a heading with no status line under it, numbered or not", () => {
    expect(stepsOfPlan(headingsPlan).map((step) => step.name)).toEqual([
      "Dig the beds",
      "Plant the beans",
      "Hub store",
      "Water butt",
    ]);
  });

  it("does not let a status line reach back past another heading", () => {
    const plan = "### 1. Dig\n\n## Notes\n\n**Status:** done\n";
    expect(progressOfPlan(plan)).toBeNull();
  });

  it("reads a heading that says Step too, and a status with no bullet or with one", () => {
    const plan = "## Step 1: Dig\n- **Status:** done\n\n## Step 2: Plant\nStatus: current\n";
    expect(progressOfPlan(plan)).toEqual({
      total: 2,
      done: 1,
      steps: ["done", "current"],
      currentSteps: [{ number: "2", name: "Plant" }],
    });
  });
});

describe("reading any plan", () => {
  it("skips what is inside a code block, such as an example of how to write a step", () => {
    const plan = "```\n- [x] **Step 9: An example**\n  - **Status:** done\n```\n\n- [ ] **Step 1: Dig**\n  - **Status:** current\n";
    expect(progressOfPlan(plan)).toMatchObject({ total: 1, done: 0 });
  });

  it("says a finished plan is all done, with nothing current", () => {
    const plan = "- [x] **Step 1: Dig**\n  - **Status:** done\n- [x] **Step 2: Plant**\n  - **Status:** done\n";
    expect(progressOfPlan(plan)).toEqual({ total: 2, done: 2, steps: ["done", "done"], currentSteps: [] });
  });

  it("gives no numbers for words with no steps in them: it never guesses", () => {
    for (const notAPlan of ["", "# Thoughts\n\n- Buy a notebook.\n- [ ] Sort the notes.\n", "**Status:** done\n"]) {
      expect(progressOfPlan(notAPlan)).toBeNull();
    }
  });

  it("understands this hub's own plan", () => {
    const own = progressOfPlan(readFileSync("PLAN.md", "utf8"));
    expect(own).not.toBeNull();
    expect(own!.total).toBeGreaterThanOrEqual(18);
    expect(own!.done).toBeGreaterThanOrEqual(12);
    expect(own!.done).toBeLessThanOrEqual(own!.total);
    expect(own!.steps).toHaveLength(own!.total);
  });
});

describe("the board's rows, in words", () => {
  it("says how many steps are done, and gets one step right", () => {
    expect(stepsDoneWords(8, 18)).toBe("8 of 18 steps done");
    expect(stepsDoneWords(0, 1)).toBe("0 of 1 step done");
  });

  it("H12: none of the board's own words is a rule code or a setting's name", () => {
    const words = [
      THIS_HUB_ONLY_WORDS,
      CANNOT_OPEN_FOLDER_WORDS,
      NO_PROJECTS_WORDS,
    ];
    for (const sentence of words) {
      expect(sentence).not.toMatch(/\b[HQ]\d{1,2}\b/);
      expect(sentence).not.toContain(HUB_PLANS_FOLDER_VARIABLE);
      expect(sentence).not.toContain("PLAN.md");
    }
  });
});

describe("where the plans are", () => {
  it("is a setting: one folder named in the environment", () => {
    expect(HUB_PLANS_FOLDER_VARIABLE).toBe("HUB_PLANS_FOLDER");
    expect(plansFolderFrom({ HUB_PLANS_FOLDER: " plans/of/mine " })).toBe("plans/of/mine");
  });

  it("is nowhere when the setting is left out or left empty", () => {
    expect(plansFolderFrom({})).toBeNull();
    expect(plansFolderFrom({ HUB_PLANS_FOLDER: "  " })).toBeNull();
  });
});

describe("the clipboard on the pixel desk", () => {
  const tableTop: Rect = { x: desk.tableAt.x, y: desk.tableAt.y, width: 41, height: 9 };
  const keyboard: Rect = { ...desk.keyboardAt, width: KEYBOARD_KEYS_ACROSS, height: 4 };
  const corners = (box: Rect) => [
    { x: box.x, y: box.y },
    { x: box.x + box.width - 1, y: box.y + box.height - 1 },
  ];
  const overlap = (first: Rect, second: Rect): boolean =>
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height;

  it("stands on the table top, no higher than its back edge, with its bottom middle on the desk's clipboard spot", () => {
    for (const corner of corners(clipboardBounds)) expect(isInsideRect(tableTop, corner.x, corner.y)).toBe(true);
    expect(clipboardBounds.x + (clipboardBounds.width - 1) / 2).toBe(desk.clipboardSpot.x);
    expect(clipboardBounds.y + clipboardBounds.height - 1).toBe(desk.clipboardSpot.y);
  });

  it("keeps clear of the keyboard, the computer's glass and the stack of paperwork", () => {
    expect(overlap(clipboardBounds, keyboard)).toBe(false);
    expect(overlap(clipboardBounds, desk.computerGlass)).toBe(false);
    expect(clipboardBounds.x + clipboardBounds.width).toBeLessThan(desk.stackSpot.x - 4);
  });

  it("is painted only inside its own bounds: a board, a clip, a sheet, and two bars", () => {
    const surface = createSurface();
    drawClipboard(surface);
    const painted = new Set<ColourName>();
    for (let y = 0; y < surface.height; y += 1) {
      for (let x = 0; x < surface.width; x += 1) {
        const colour = colourAt(surface, x, y);
        if (colour === null) continue;
        expect(isInsideRect(clipboardBounds, x, y), `${x},${y}`).toBe(true);
        painted.add(colour);
      }
    }
    expect([...painted].sort()).toEqual(["cream", "grass", "ink", "lamp", "mist", "wood"]);
  });

  it("is drawn with the desk, so the village picture has it lying on the table", () => {
    const without = createSurface();
    const withClipboard = createSurface();
    drawVillage(without, plazaStateAt(4200));
    drawVillage(withClipboard, plazaStateAt(4200), undefined, undefined, [clipboardOnTheDesk]);
    expect(clipboardOnTheDesk.footY).toBe(desk.footY);

    let changedInside = 0;
    for (let y = 0; y < without.height; y += 1) {
      for (let x = 0; x < without.width; x += 1) {
        if (colourAt(without, x, y) === colourAt(withClipboard, x, y)) continue;
        expect(isInsideRect(clipboardBounds, x, y), `${x},${y}`).toBe(true);
        changedInside += 1;
      }
    }
    expect(changedInside).toBeGreaterThan(clipboardBounds.width * clipboardBounds.height * 0.8);
  });
});
