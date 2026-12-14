import { describe, expect, it } from "vitest";
import { CREW_MISSION } from "../../config/crew-mission";
import { hallVoiceOf } from "../../scripts/hub/hall";
import { roundPromptOf } from "../../scripts/hub/improve-round";
import { houseContextOf } from "../../scripts/hub/talk-to-house";

describe("the crew's mission rides along on every session", () => {
  it("keeps the owner's order of work: build, improve, outreach, then the money crew", () => {
    const order = ["1. Build", "2. Improve", "3. Outreach", "4. The rest of the time is the money crew"].map((words) => CREW_MISSION.indexOf(words));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(CREW_MISSION).toMatch(/Skip it, note it in one line for them, and move to the next thing/);
  });

  it("reaches house chats and /parallel builds, improvement rounds and the hall", () => {
    expect(houseContextOf("", "")).toContain(CREW_MISSION);
    expect(roundPromptOf("demo-day", "improve/2026-12-14", "2026-12-14")).toContain(CREW_MISSION);
    expect(hallVoiceOf([])).toContain(CREW_MISSION);
  });
});
