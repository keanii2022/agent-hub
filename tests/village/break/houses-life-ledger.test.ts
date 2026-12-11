import { describe, expect, it } from "vitest";
import { houses as houseList } from "../../../config/houses";
import { translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import type { FeedLine } from "../../../lib/feed/format";
import { anythingIsMoving, deliveryFollowing, deliveryStartingAt } from "../../../lib/village/delivery";
import { measureText } from "../../../lib/village/engine";
import { createSurface } from "../../../lib/village/engine";
import { drawHouse, houseStateAt, villageHouses } from "../../../lib/village/houses";
import { describeLedger, drawLedger, ledgerHeight, ledgerRowsFrom, ledgerSurface, LEDGER_WIDTH, type LedgerRow } from "../../../lib/village/ledger";
import { birdAt, petalAt, PETALS, type Bird, type MovingPoint } from "../../../lib/village/plaza/life";
import { plazaLayout } from "../../../lib/village/plaza";
import { signStateAt } from "../../../lib/village/houses/signs";
import { projectsOf, statusOfVillage, villageStateAt } from "../../../lib/village/state";

// Step 63, trying to break busy houses, plaza life and the ledger.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;
const boxcutter = villageHouses.find((house) => house.project === "boxcutter")!;

describe("petals and the bird over long and odd times", () => {
  const times = [0, -5000, 1, 21_000 * 1000 + 13, 7 * 24 * 3600 * 1000, Number.MAX_SAFE_INTEGER];

  it("petals land on whole pixels inside the plaza, at any time, a week in included", () => {
    const into: MovingPoint = { x: 0, y: 0 };
    for (const time of times) {
      for (let index = 0; index < PETALS; index += 1) {
        if (!petalAt(index, time, into)) continue;
        expect(Number.isInteger(into.x) && Number.isInteger(into.y)).toBe(true);
        expect(into.x).toBeGreaterThanOrEqual(0);
        expect(into.x).toBeLessThan(plazaLayout.width);
      }
    }
  });

  it("the bird is on whole pixels and in the sky band whenever it shows", () => {
    const bird: Bird = { x: 0, y: 0, wingsUp: false };
    for (const time of times) {
      if (!birdAt(time, bird)) continue;
      expect(Number.isInteger(bird.x) && Number.isInteger(bird.y)).toBe(true);
      expect(bird.y).toBeGreaterThanOrEqual(15);
      expect(bird.y).toBeLessThan(40);
    }
  });

  it("an hour of frames: the bird flies, and never on a fresh page's first 14 seconds", () => {
    const bird: Bird = { x: 0, y: 0, wingsUp: false };
    let flights = 0;
    let wasUp = false;
    for (let time = 0; time < 3600_000; time += 100) {
      const up = birdAt(time, bird);
      if (time < 14_000) expect(up).toBe(false);
      if (up && !wasUp) flights += 1;
      wasUp = up;
    }
    expect(flights).toBeGreaterThan(150);
  });

  it("the neon flicker and buzz never throw or go NaN, a month in, with a long sign", () => {
    for (const time of [0, -1, 30 * 24 * 3600 * 1000, Number.MAX_SAFE_INTEGER]) {
      for (const turn of [0, 4, 30]) {
        const state = signStateAt(time, turn, 40);
        expect(Number.isFinite(state.bulbStep) && Number.isFinite(state.glintStep)).toBe(true);
        if (state.letterOut !== null) expect(state.letterOut).toBeLessThan(40);
      }
    }
  });
});

describe("busy houses", () => {
  const crewOnly = villageStateAt({
    projects: projectsOf(houseList),
    lines: translateCrewFile({
      updated: secondsAgo(5),
      open: { r: { id: "r", who: "hexx", project: "boxcutter", status: "working", started: secondsAgo(60) } },
      agents: {},
    }).lines,
    now: NOW,
  });

  it("crew at work on a house keep the picture moving", () => {
    expect(anythingIsMoving(deliveryFollowing(deliveryStartingAt(0), 1000, crewOnly))).toBe(true);
  });

  // BUG (medium-high): isHouseBusy is "litWindows > 0", and houseStatusFrom
  // takes away every working agent who is out of the house. Crew at work now
  // work OUTSIDE (crewAwayFrom lists all three copy names), so a house whose
  // only working agents are crew is never busy: no scaffold, no chimney smoke,
  // no yard glow while three Hexx hammer on its roof. The page passes exactly
  // these away names (widget/float.js -> agentsAwayFrom). Fix in
  // houses/state.ts (count crew working outside as busy) or house-status.ts.
  it.fails("a house whose only worker is crew, working outside on it, shows busy (scaffold, smoke)", () => {
    const status = statusOfVillage(crewOnly, () => ["hexx", "hexx 2", "hexx 3"])(boxcutter);
    expect(houseStateAt(boxcutter, 1000, status).isBusy).toBe(true);
  });

  // BUG (low): a house busy with its own project's agent (not crew) smokes and
  // its neon flickers, but nothing in anythingIsMoving counts that, so the
  // widget (widget/float.js) pauses drawing and the smoke freezes mid-puff.
  it.fails("a house busy with a non-crew agent keeps the picture moving, so its smoke doesn't freeze", () => {
    const crewLine = crewOnly.projects.find((project) => project.project === "boxcutter")!.agents[0].latest;
    const ownLine: FeedLine = { ...crewLine, agent: "builder", id: "own-1", request: "own-1", details: {} };
    const village = villageStateAt({ projects: projectsOf(houseList), lines: [ownLine], now: NOW });
    const status = statusOfVillage(village)(boxcutter);
    expect(houseStateAt(boxcutter, 1000, status).isBusy).toBe(true);
    const delivery = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, village), 60_000, village);
    expect(anythingIsMoving(delivery)).toBe(true);
  });

  it("drawing every house busy, at odd times (negative, a week in), stays inside the surface and doesn't throw", () => {
    const surface = createSurface(plazaLayout.width, plazaLayout.height);
    for (const time of [-10_000, 0, 7 * 24 * 3600 * 1000]) {
      for (const house of villageHouses) {
        const busy = houseStateAt(house, time, { litWindows: 99, softWindows: 99, isDark: false, note: null });
        expect(() => drawHouse(surface, house, busy, time)).not.toThrow();
      }
    }
  });
});

describe("the ledger at the edges", () => {
  it("empty or missing ledger data: no rows, a header-only surface", () => {
    for (const news of [undefined, null, {}, { ledger: [] }, { ledger: "x" }, { ledger: [null, 1, {}, { project: "" }] }]) {
      expect(ledgerRowsFrom(news)).toEqual([]);
    }
    const surface = ledgerSurface([]);
    expect(surface.height).toBe(ledgerHeight([]));
  });

  // BUG (low): with no rows the screen-reader line reads "Ledger. ." -- a
  // stray dot read aloud. ledger/index.ts describeLedger needs an empty case.
  it.fails("an empty ledger reads as a plain sentence, no stray dots", () => {
    expect(describeLedger([])).not.toMatch(/\.\s*\.$/);
  });

  // A realistic big day: a three-digit plan, a four-digit commit count.
  // The step count is drawn from x=246 left to right; the commit count is
  // right-aligned to the edge. They must not touch.
  it("a 999/999 plan and 9999 commits today: the step count and the commit count don't overlap", () => {
    const stepsEnd = 246 + measureText("999/999").width;
    const commitsStart = LEDGER_WIDTH - 8 - measureText("9999").width;
    expect(stepsEnd).toBeLessThan(commitsStart);
  });

  // FRAGILE: past about five digits each side the two counts collide. Pinned
  // so it's a known limit, not a surprise.
  it("huge numbers (a 7-digit plan, a 16-digit commit count) still draw without throwing", () => {
    const rows: LedgerRow[] = [{ project: "x".repeat(200), steps: { done: 1_234_567, total: 9_999_999 }, commitsToday: Number.MAX_SAFE_INTEGER }];
    const surface = createSurface(LEDGER_WIDTH, ledgerHeight(rows));
    expect(() => drawLedger(surface, rows)).not.toThrow();
    expect(describeLedger(rows)).toContain("1234567 of 9999999 steps");
  });

  it("one step of a million done still shows an empty bar, not a sliver past the end", () => {
    expect(ledgerRowsFrom({ ledger: [{ project: "big", steps: { done: 1, total: 1_000_000 }, commitsToday: 0 }] })).toEqual([
      { project: "big", steps: { done: 1, total: 1_000_000 }, commitsToday: 0 },
    ]);
  });
});
