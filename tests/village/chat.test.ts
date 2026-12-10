import { describe, expect, it } from "vitest";
import { stepsOfPlan } from "../../lib/village/clipboard";
import { CHAT_AGENT, chatPlanOf, newsWithChatWorking, planCardLines, planHeaderLines } from "../../lib/village/chat";
import { frozenVillage, withProject } from "./state/frozen-village";

const PLAN = [1, 2, 3, 4, 5, 6]
  .map((step) => `### ${step}. Step number ${step}\n\n**Status:** ${step <= 2 ? "done" : step === 3 ? "current" : "not started"}\n`)
  .join("\n");

describe("the plan at the top of a house's chat", () => {
  it("says the steps done of the total, the current step and the next three", () => {
    const plan = chatPlanOf(stepsOfPlan(PLAN));
    expect(planHeaderLines(plan)).toEqual([
      "2 of 6 steps done",
      "Now: 3. Step number 3",
      "Next: 4. Step number 4 / 5. Step number 5 / 6. Step number 6",
    ]);
  });

  it("says so plainly when there is no plan, or every step is done", () => {
    expect(planHeaderLines(chatPlanOf([]))).toEqual(["No plan the hub can read."]);
    expect(planHeaderLines(chatPlanOf(stepsOfPlan(PLAN.replaceAll(/current|not started/g, "done"))))).toEqual(["6 of 6 steps done", "Every step is done."]);
  });

  it("the web hub's plan card reads the house's whiteboard", () => {
    const boards = [{ project: "kite", lines: [{ number: "3", name: "Tails", isCurrent: true }, { number: "4", name: "Strings", isCurrent: false }] }];
    expect(planCardLines("kite", boards)).toEqual(["Now: 3. Tails", "Next: 4. Strings"]);
    expect(planCardLines("other", boards)).toEqual(["No plan the hub can read."]);
  });
});

describe("a house while its Claude answers", () => {
  it("has its Claude at work in it, once, and leaves every other house alone", () => {
    const before = frozenVillage.projects.find((state) => state.project === "boxcutter")!;
    const news = newsWithChatWorking(frozenVillage, "boxcutter");
    if (typeof news === "string") throw new Error("The news went missing");
    const after = news.projects.find((state) => state.project === "boxcutter")!;
    expect(after.workingCount).toBe(before.workingCount + 1);
    expect(after.agents.at(-1)).toMatchObject({ name: CHAT_AGENT, isWorking: true });
    expect(newsWithChatWorking(news, "boxcutter")).toEqual(news);
    expect(news.projects.filter((state) => state.project !== "boxcutter")).toEqual(frozenVillage.projects.filter((state) => state.project !== "boxcutter"));
  });

  it("keeps a dark house dark, and news that hasn't come stays as it is", () => {
    const dark = withProject("boxcutter", { isDark: true, agents: [], workingCount: 0 });
    expect(newsWithChatWorking(dark, "boxcutter")).toEqual(dark);
    expect(newsWithChatWorking("loading", "boxcutter")).toBe("loading");
  });
});
