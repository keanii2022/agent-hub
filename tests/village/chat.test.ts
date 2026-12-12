import { describe, expect, it } from "vitest";
import { stepsOfPlan } from "../../lib/village/clipboard";
import { chatPlanOf, newsWithChatWorking, planHeaderLines } from "../../lib/village/chat";
import { frozenVillage, withProject } from "./state/frozen-village";

const PLAN = [1, 2, 3, 4, 5, 6]
  .map((step) => `### ${step}. Step number ${step}\n\n**Status:** ${step <= 2 ? "done" : step === 3 ? "current" : "not started"}\n`)
  .join("\n");

describe("the plan at the top of a house's chat", () => {
  it("says in one plain line the step being worked on and how far along the plan is", () => {
    expect(planHeaderLines(chatPlanOf(stepsOfPlan(PLAN)))).toEqual(["Working on step 3. Step number 3 · 2 of 6 done"]);
    const dated = PLAN.replace("Step number 3", "Free tools (Keani 2026-12-11)");
    expect(planHeaderLines(chatPlanOf(stepsOfPlan(dated)))).toEqual(["Working on step 3. Free tools · 2 of 6 done"]);
  });

  it("says so plainly when there is no plan, or every step is done", () => {
    expect(planHeaderLines(chatPlanOf([]))).toEqual(["No plan the hub can read."]);
    expect(planHeaderLines(chatPlanOf(stepsOfPlan(PLAN.replaceAll(/current|not started/g, "done"))))).toEqual(["Every step is done (6 of 6 done)."]);
  });
});

describe("a house while its chat answers", () => {
  it("has the answering crew member at work in it, once, and leaves every other house alone", () => {
    const before = frozenVillage.projects.find((state) => state.project === "boxcutter")!;
    const news = newsWithChatWorking(frozenVillage, "boxcutter", "jig");
    if (typeof news === "string") throw new Error("The news went missing");
    const after = news.projects.find((state) => state.project === "boxcutter")!;
    expect(after.workingCount).toBe(before.workingCount + 1);
    expect(after.agents.at(-1)).toMatchObject({ name: "jig", isWorking: true });
    expect(after.agents.some((agent) => agent.name === "Claude")).toBe(false);
    expect(newsWithChatWorking(news, "boxcutter", "jig")).toEqual(news);
    expect(news.projects.filter((state) => state.project !== "boxcutter")).toEqual(frozenVillage.projects.filter((state) => state.project !== "boxcutter"));
  });

  it("keeps a dark house dark, and news that hasn't come stays as it is", () => {
    const dark = withProject("boxcutter", { isDark: true, agents: [], workingCount: 0 });
    expect(newsWithChatWorking(dark, "boxcutter", "jig")).toEqual(dark);
    expect(newsWithChatWorking("loading", "boxcutter", "jig")).toBe("loading");
  });
});
