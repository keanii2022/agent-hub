import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { projectsWithApprovalWaiting } from "../../../lib/feed/translators/chat-approvals";
import { houseBadgeOf, houseStateAt, signStateAt, villageHouses, type HouseStatus } from "../../../lib/village/houses";
import { houseStatusFrom, needsYouIn, planOf, villageStateAt, type VillageState } from "../../../lib/village/state";
import { houseNoteName } from "../../../scripts/hub/house-notes";
import { feedLine, momentAt } from "../../feed/lines";
import { SCREENSHOT_MS, coloursIn, villageAt } from "./helpers";
import type { Rect } from "../../../lib/village/plaza";

const house = villageHouses.find((placed) => placed.project === "boxcutter")!;
const topper: Rect = { ...house.sign!.topperAt, width: 13, height: 11 };
const lit: HouseStatus = { litWindows: 1, softWindows: 0, isDark: false, note: null };

const quiet: VillageState = villageStateAt({
  projects: [{ project: "boxcutter" }],
  lines: [feedLine({ project: "boxcutter", at: "01:00", agent: "builder", what: "Fixing the date" })],
  now: momentAt("02:00"),
});
const asking: VillageState = villageStateAt({
  projects: [{ project: "boxcutter" }],
  lines: [feedLine({ project: "boxcutter", at: "01:00", agent: "checker", step: "ask", what: "OK to send it?", status: "needs_human" })],
  now: momentAt("02:00"),
});

function pictureWith(status: HouseStatus, timeMs: number = SCREENSHOT_MS) {
  return villageAt(timeMs, [house], () => status);
}

describe("one badge per house, each with one meaning", () => {
  it('picks "!" for needs-you over a tick, a tick only for a finished plan, and nothing otherwise', () => {
    expect(houseBadgeOf({ ...lit, needsYou: true, plan: "done" })).toBe("needs you");
    expect(houseBadgeOf({ ...lit, plan: "done" })).toBe("done");
    expect(houseBadgeOf({ ...lit, plan: "under way" })).toBeNull();
    expect(houseBadgeOf({ ...lit, plan: "none" })).toBeNull();
    expect(houseBadgeOf(lit)).toBeNull();
    expect(houseBadgeOf({ ...lit, isDark: true, plan: "done" })).toBeNull();
    expect(houseBadgeOf({ ...lit, isDark: true, needsYou: true })).toBe("needs you");
  });

  it('draws a lime tick for a finished plan and a calm amber "!" for needs-you, never red', () => {
    const done = coloursIn(pictureWith({ ...lit, plan: "done" }), topper);
    expect(done).toContain("lime");
    expect(done).not.toContain("lamp");
    const needsYou = coloursIn(pictureWith({ ...lit, needsYou: true }), topper);
    expect(needsYou).toContain("lamp");
    expect(needsYou).toContain("bark");
    expect(needsYou).not.toContain("ember");
    expect(needsYou).not.toContain("lime");
  });

  it('pulses the "!": an amber glow round it most of a round, gone for a moment', () => {
    const glowRing: Rect = { x: topper.x - 2, y: topper.y + 4, width: 2, height: 3 };
    const dimAt = [...Array(1400).keys()].find((timeMs) => !signStateAt(timeMs, house.listOrder, 9).topperIsBright)!;
    expect(coloursIn(pictureWith({ ...lit, needsYou: true }), glowRing)).toContain("lamp");
    expect(coloursIn(pictureWith({ ...lit, needsYou: true }, dimAt), glowRing)).not.toContain("lamp");
  });

  it(`keeps a no-plan house's sign dimmed, and its "!" still pulsing`, () => {
    const state = houseStateAt(house, SCREENSHOT_MS, { ...lit, plan: "none", needsYou: true });
    expect(state.sign?.isLit).toBe(false);
    expect(state.sign?.topperIsBright).toBe(true);
    expect(houseStateAt(house, SCREENSHOT_MS, { ...lit, plan: "under way" }).sign?.isLit).toBe(true);
  });

  it("rings the picked house's sign softly in cloud, and no other", () => {
    const board = house.sign!.board;
    const ring: Rect = { x: board.x + 4, y: board.y - 2, width: board.width - 8, height: 1 };
    expect(coloursIn(pictureWith({ ...lit, isPicked: true }), ring)).toEqual(new Set(["cloud"]));
    expect(coloursIn(pictureWith(lit), ring)).not.toContain("cloud");
  });
});

describe("what the news says needs the owner, and how far a plan is", () => {
  it("needs-you is a waiting question or a waiting chat approval", () => {
    expect(needsYouIn(quiet, "boxcutter")).toBe(false);
    expect(needsYouIn(asking, "boxcutter")).toBe(true);
    expect(needsYouIn({ ...quiet, approvalsWaiting: ["boxcutter"] }, "boxcutter")).toBe(true);
    expect(houseStatusFrom(house, { ...quiet, approvalsWaiting: ["boxcutter"] })).toMatchObject({ needsYou: true });
    expect(houseStatusFrom(house, quiet)).not.toHaveProperty("needsYou");
  });

  it("reads the plan off the whiteboards: none, under way, done, or unknown when the hub reads no plans", () => {
    expect(planOf(quiet, "boxcutter")).toBeUndefined();
    expect(planOf({ ...quiet, whiteboards: [] }, "boxcutter")).toBe("none");
    expect(planOf({ ...quiet, whiteboards: [{ project: "boxcutter", lines: null }] }, "boxcutter")).toBe("none");
    expect(planOf({ ...quiet, whiteboards: [{ project: "boxcutter", lines: [] }] }, "boxcutter")).toBe("done");
    const underWay = { ...quiet, whiteboards: [{ project: "boxcutter", lines: [{ number: "2", name: "Ship", isCurrent: true }] }] };
    expect(planOf(underWay, "boxcutter")).toBe("under way");
  });

  it("marks only the picked project's house", () => {
    expect(houseStatusFrom(house, quiet, [], "boxcutter")).toMatchObject({ isPicked: true });
    expect(houseStatusFrom(house, quiet, [], "elsewhere")).not.toHaveProperty("isPicked");
  });
});

describe("chat approvals waiting, read from the hub's notes", () => {
  const now = new Date("2026-12-11T10:00:00Z");

  function chatsWith(requests: Record<string, object[]>): string {
    const folder = mkdtempSync(join(tmpdir(), "approvals-"));
    for (const [project, list] of Object.entries(requests)) {
      const approvals = join(folder, `${houseNoteName(project)}.approvals`);
      mkdirSync(approvals);
      list.forEach((request, index) => writeFileSync(join(approvals, `${index}.json`), JSON.stringify(request)));
    }
    return folder;
  }

  it("names houses with an unanswered request younger than the timeout, in the order asked about", () => {
    const folder = chatsWith({
      Kite: [{ askedAt: "2026-12-11T09:58:00Z" }],
      answered: [{ askedAt: "2026-12-11T09:59:00Z", answer: "allow" }],
      stale: [{ askedAt: "2026-12-11T09:40:00Z" }],
      boxcutter: [{ askedAt: "2026-12-11T09:59:30Z" }],
    });
    writeFileSync(join(folder, `${houseNoteName("broken")}.approvals`), "not a folder");
    expect(projectsWithApprovalWaiting(folder, ["boxcutter", "Kite", "answered", "stale", "broken", "absent"], now)).toEqual([
      "boxcutter",
      "Kite",
    ]);
  });

  it("skips a request it can't read rather than guessing", () => {
    const folder = chatsWith({ boxcutter: [] });
    writeFileSync(join(folder, "boxcutter.approvals", "half.json"), "{ not json");
    expect(projectsWithApprovalWaiting(folder, ["boxcutter"], now)).toEqual([]);
  });
});
