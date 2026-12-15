import { describe, expect, it } from "vitest";
import { stepsBeforeLater } from "../../lib/hub/plans-on-disk";
import { tickedPlan } from "../../mcp/tick-plan";

const statesOf = (text: string) => stepsBeforeLater(text).map((step) => `${step.number}:${step.state}`);

const SET_ASIDE_PLAN = `# Plan

- [x] **Step 1: Start**
  - **Status:** done

- [ ] **Step 2: Build**
  - **Status:** current

- [ ] **Step 3: Tablet look**
  - **Status:** parked (no tablet yet)

- [ ] **Step 4: Sign in**
  - **Status:** blocked on the owner

- [ ] **Step 5: Polish**
  - **Status:** not-started
`;

const GREW_AFTER_LATER = `# Plan

- [x] **Step 1: Start**
  - **Status:** done

---

## Later (not now)

- **More houses:** someday.
- [ ] **Step 9: An idea, not a step**
  - **Status:** not started

---

- [ ] **Step 2: Chat**
  - **Status:** current

- [ ] **Step 3: Phone**
  - **Status:** not-started

## Calls to review

- **Step 2: a note**, not a step.
`;

describe("ticking a step done hands 'current' on", () => {
  it("past a parked step and one blocked on the owner, to the next step that can be built", () => {
    const after = tickedPlan(SET_ASIDE_PLAN, "2", "done") ?? "";
    expect(after).toContain("**Status:** parked (no tablet yet)");
    expect(after).toContain("**Status:** blocked on the owner");
    expect(after).toContain("- [ ] **Step 5: Polish**\n  - **Status:** current");
  });

  it("to nobody when only set-aside steps are left, leaving them as they were", () => {
    const plan = SET_ASIDE_PLAN.replace("**Status:** not-started", "**Status:** done").replace("- [ ] **Step 5", "- [x] **Step 5");
    const after = tickedPlan(plan, "2", "done") ?? "";
    expect(after).not.toMatch(/Status:\*\* current/);
    expect(after).toContain("**Status:** parked (no tablet yet)");
  });
});

describe("a plan that kept growing after its Later list", () => {
  it("counts the steps under the rule line, and still leaves out the Later ideas", () => {
    expect(statesOf(GREW_AFTER_LATER)).toEqual(["1:done", "2:current", "3:not yet"]);
  });

  it("ticks those steps, and the Later list comes out untouched", () => {
    const after = tickedPlan(GREW_AFTER_LATER, "2", "done") ?? "";
    expect(statesOf(after)).toEqual(["1:done", "2:done", "3:current"]);
    const laterOf = (text: string) => text.slice(text.indexOf("## Later"), text.indexOf("- [", text.indexOf("Step 9") + 1));
    expect(laterOf(after)).toBe(laterOf(GREW_AFTER_LATER));
    expect(tickedPlan(GREW_AFTER_LATER, "9", "done")).toBeNull();
  });

  it("a Later list with a rule line but no steps after it still ends the plan", () => {
    const plan = "# P\n\n- [ ] **Step 1: a**\n  - **Status:** current\n\n## Later\n\n- [ ] **Step 2: idea**\n  - **Status:** not started\n\n---\n\n## Notes\n\n- [ ] **Step 3: a note**\n";
    expect(statesOf(plan)).toEqual(["1:current"]);
    expect(tickedPlan(plan, "3", "done")).toBeNull();
  });
});
