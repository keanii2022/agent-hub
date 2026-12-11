import { describe, expect, it } from "vitest";
import { stepsOfPlan } from "../../lib/village/clipboard";
import { PLAN_BRIEF_LETTERS_AT_MOST, planBriefFrom } from "../../scripts/hub/plan-brief";

const briefOf = (text: string) => planBriefFrom(text, stepsOfPlan(text));

describe("the plan's basics for a reply (step 60e)", () => {
  it("tells progress, each current step with its goal, and the next step not done", () => {
    const plan = [
      "- [x] **Step 1: Kites**",
      "- [ ] **Step 2: Strings**",
      "  - **Status:** current",
      "  - **Goal:** tie every `kite` to a string.",
      "- [ ] **Step 3: Tails**",
      "  - **Status:** not started",
      "  First line under it.",
      "- [x] **Step 4: Old**",
      "  - **Status:** done",
    ].join("\n");
    expect(briefOf(plan)).toBe(
      [
        "The house's plan right now (from its PLAN.md): 1 of 3 steps done.",
        "Current step:",
        "- Step 2: Strings",
        "  Goal: tie every kite to a string.",
        "Next step not done yet:",
        "- Step 3: Tails",
        "  Goal: First line under it.",
        "Answer what's next, what's left or what could go wrong from this. Read PLAN.md only when you need more than it says.",
      ].join("\n"),
    );
  });

  it("names a plan with no current step, a finished plan, and gives nothing for a plan without steps", () => {
    expect(briefOf("### 1. Kites\n- **Status:** not started\n")).toContain("No step is marked current.\nNext step not done yet:\n- Step 1: Kites");
    expect(briefOf("### 1. Kites\n- **Status:** done\n")).toContain("Every step is done.");
    expect(briefOf("# Just notes\n")).toBe("");
  });

  it("stays within its cap on a huge plan and still ends with what to do with it", () => {
    const steps = Array.from({ length: 40 }, (_, at) => `### ${at + 1}. Step number ${at + 1}\n- **Status:** current\n- Scope: ${"long words ".repeat(60)}`).join("\n\n");
    const brief = briefOf(steps);
    expect(brief.length).toBeLessThanOrEqual(PLAN_BRIEF_LETTERS_AT_MOST);
    expect(brief).toContain("Current steps (first 3 of 40):");
    expect(brief.endsWith("Read PLAN.md only when you need more than it says.")).toBe(true);
  });
});
