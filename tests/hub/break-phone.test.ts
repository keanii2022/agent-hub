import { afterEach, describe, expect, it } from "vitest";
import { funWordsOf, gitStateOf, gitWordsOf } from "../../scripts/hub/chat-status";

// Break round 2026-12-15: each test here showed a real bug when written.

describe("chat status strip under odd input", () => {
  const zoneBefore = process.env.TZ;
  afterEach(() => {
    if (zoneBefore === undefined) delete process.env.TZ;
    else process.env.TZ = zoneBefore;
  });

  it("the save streak doesn't skip the day the clocks spring forward", () => {
    process.env.TZ = "America/New_York";
    // 2026-03-08 has only 23 hours there; 'now' is just after midnight on the 9th.
    const now = new Date(2026, 2, 9, 0, 30).getTime();
    expect(funWordsOf("2026-03-09\n2026-03-08\n2026-03-07", now)).toContain("3-day streak");
  });

  it("the save streak doesn't count the day the clocks fall back twice", () => {
    process.env.TZ = "America/New_York";
    // 2026-11-01 has 25 hours there; 'now' is late that evening.
    const now = new Date(2026, 10, 1, 23, 30).getTime();
    expect(funWordsOf("2026-11-01\n2026-10-31", now)).toContain("2-day streak");
  });

  it("a branch whose upstream was deleted is not called pushed", () => {
    // `git status -b` after the remote branch is removed: nothing there holds this work any more.
    expect(gitWordsOf(gitStateOf("## step-9...origin/step-9 [gone]\n"))).not.toBe("pushed");
  });
});
