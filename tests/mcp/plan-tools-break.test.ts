import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stepsBeforeLater } from "../../app/api/clipboard/plans-on-disk";
import { stepsTool, tickTool, type PlanToolHub } from "../../mcp/plan-tools";

// Trying to break the MCP tick: odd names, odd steps, odd plans, links.

const PLAN = `# Bakery

## Steps

- [x] **Step 1: Oven**
  - **Status:** done
- [ ] **Step 2: Dough**
  - **Status:** current
  - Status code: 200 from the flour API
- [ ] **Step 3: Shop sign**
  - **Status:** not started

## Later (not now)

- [ ] **Step 3: Shop sign, the neon one**
  - **Status:** not started
### 4. Second shop
**Status:** not started
`;

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function shelf(plans: Record<string, string> = { bakery: PLAN }): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-tick-break-"));
  folders.push(folder);
  for (const [project, text] of Object.entries(plans)) {
    mkdirSync(join(folder, project));
    writeFileSync(join(folder, project, "PLAN.md"), text);
  }
  return folder;
}

const hubOn = (folder: string): PlanToolHub => ({ plans: () => ({ plansFolder: folder, hubFolder: folder }) });
const planOf = (folder: string, project = "bakery") => readFileSync(join(folder, project, "PLAN.md"), "utf8");
const statesOf = (text: string) => stepsBeforeLater(text).map((step) => `${step.number}:${step.state}`);

describe("tick, with names that could fool it", () => {
  it("ticks only the exact project when another name contains it", () => {
    const folder = shelf({ bakery: PLAN, "bakery-two": PLAN, "my-bakery": PLAN });
    expect(tickTool.call(hubOn(folder), { project: "  BAKERY ", step: "2" }).refused).toBe(false);
    expect(statesOf(planOf(folder))).toEqual(["1:done", "2:done", "3:current"]);
    expect(planOf(folder, "bakery-two")).toBe(PLAN);
    expect(planOf(folder, "my-bakery")).toBe(PLAN);
  });

  it("refuses a name that isn't text, or is empty, writing nothing", () => {
    const folder = shelf();
    for (const project of [undefined, null, 42, ["bakery"], { name: "bakery" }, "", "   "]) {
      expect(tickTool.call(hubOn(folder), { project, step: "2" }).refused).toBe(true);
    }
    expect(planOf(folder)).toBe(PLAN);
  });

  it("steps' loose match never reaches into a private folder or a dot folder", () => {
    const folder = shelf({ bakery: PLAN, ".secret": PLAN });
    expect(stepsTool.call(hubOn(folder), { project: "secret" }).refused).toBe(true);
  });
});

describe("tick, with steps that don't exist", () => {
  it("refuses unknown, padded, worded and empty step numbers, writing nothing", () => {
    const folder = shelf();
    for (const step of ["99", "02", "Step 2", "2.", "", "   ", null, undefined, true, { n: 2 }]) {
      expect(tickTool.call(hubOn(folder), { project: "bakery", step }).refused).toBe(true);
    }
    expect(planOf(folder)).toBe(PLAN);
    expect(readdirSync(join(folder, "bakery"))).toEqual(["PLAN.md"]);
  });

  it("takes a step given as a number or with spaces around it", () => {
    const folder = shelf();
    expect(tickTool.call(hubOn(folder), { project: "bakery", step: 2 }).refused).toBe(false);
    expect(tickTool.call(hubOn(folder), { project: "bakery", step: " 3 " }).refused).toBe(false);
    expect(statesOf(planOf(folder))).toEqual(["1:done", "2:done", "3:done"]);
  });

  it("a step 4 that lives only under Later is refused", () => {
    const folder = shelf();
    expect(tickTool.call(hubOn(folder), { project: "bakery", step: "4" }).refused).toBe(true);
    expect(planOf(folder)).toBe(PLAN);
  });
});

describe("tick, leaving the rest of the plan alone", () => {
  it("a step number also used under Later ticks only the real step, and the Later list is untouched", () => {
    const folder = shelf();
    tickTool.call(hubOn(folder), { project: "bakery", step: "3" });
    const after = planOf(folder);
    expect(after.slice(after.indexOf("## Later"))).toBe(PLAN.slice(PLAN.indexOf("## Later")));
    expect(after).toContain("- [x] **Step 3: Shop sign**\n  - **Status:** done");
  });

  it("a 'Status code:' note under the step is never rewritten", () => {
    const folder = shelf();
    tickTool.call(hubOn(folder), { project: "bakery", step: "2" });
    expect(planOf(folder)).toContain("  - Status code: 200 from the flour API");
  });

  it("tick then undo gives back the same step states", () => {
    const folder = shelf();
    tickTool.call(hubOn(folder), { project: "bakery", step: "2" });
    expect(tickTool.call(hubOn(folder), { project: "bakery", step: "2", undo: true }).refused).toBe(false);
    expect(statesOf(planOf(folder))).toEqual(statesOf(PLAN));
  });

  it("undo on a step that isn't done changes nothing, leaving one current step", () => {
    const folder = shelf();
    tickTool.call(hubOn(folder), { project: "bakery", step: "3", undo: true });
    expect(statesOf(planOf(folder)).filter((state) => state.endsWith(":current"))).toHaveLength(1);
  });

  it("a plan saved with Windows line endings ticks and keeps its line endings", () => {
    const crlf = PLAN.replace(/\n/g, "\r\n");
    const folder = shelf({ bakery: crlf });
    expect(tickTool.call(hubOn(folder), { project: "bakery", step: "2" }).refused).toBe(false);
    const after = planOf(folder);
    expect(after.replace(/\r\n/g, "")).not.toContain("\n");
    expect(statesOf(after.replace(/\r\n/g, "\n"))).toEqual(["1:done", "2:done", "3:current"]);
    expect(after).toContain("Status code: 200 from the flour API");
  });
});

describe("tick through links", () => {
  it("works when the plans folder itself is a link, writing the real file and leaving the link", () => {
    const real = shelf();
    const linkHome = mkdtempSync(join(tmpdir(), "hub-tick-link-"));
    folders.push(linkHome);
    const linked = join(linkHome, "plans");
    symlinkSync(real, linked);
    expect(tickTool.call(hubOn(linked), { project: "bakery", step: "2" }).refused).toBe(false);
    expect(statesOf(planOf(real))).toEqual(["1:done", "2:done", "3:current"]);
  });

  it("a project folder that links to another project inside the plans folder can't tick outside it", () => {
    const folder = shelf();
    const outside = shelf({ elsewhere: PLAN });
    symlinkSync(join(outside, "elsewhere"), join(folder, "linked"));
    expect(tickTool.call(hubOn(folder), { project: "linked", step: "2" }).refused).toBe(true);
    expect(planOf(outside, "elsewhere")).toBe(PLAN);
  });
});
