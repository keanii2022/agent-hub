import { describe, expect, it } from "vitest";
import { colourAt, type ColourName } from "../../lib/village/engine";
import { COMMIT_DOTS_AT_MOST, LEDGER_WIDTH, commitDotsOf, describeLedger, ledgerRowsFrom, ledgerSurface, type LedgerRow } from "../../lib/village/ledger";

// The ledger read from across the room: dots for today's commits, a red "!"
// on a row that waits on the owner. Every project here is invented.

const FIRST_ROW_TOP = 19;
const RIGHT_EDGE = LEDGER_WIDTH - 8;

function countIn(row: LedgerRow, colour: ColourName, from: number, to: number, top: number = FIRST_ROW_TOP): number {
  const surface = ledgerSurface([row]);
  let count = 0;
  for (let x = from; x < to; x += 1) if (colourAt(surface, x, top + 2) === colour) count += 1;
  return count;
}

describe("commits today as dots", () => {
  it("is a dot per commit up to the cap, and the rest as more", () => {
    expect(commitDotsOf(0)).toEqual({ dots: 0, more: 0 });
    expect(commitDotsOf(3)).toEqual({ dots: 3, more: 0 });
    expect(commitDotsOf(COMMIT_DOTS_AT_MOST)).toEqual({ dots: COMMIT_DOTS_AT_MOST, more: 0 });
    expect(commitDotsOf(COMMIT_DOTS_AT_MOST + 4)).toEqual({ dots: COMMIT_DOTS_AT_MOST, more: 4 });
  });

  it("draws one two-pixel lamp dot per commit, right-aligned under the heading", () => {
    const row: LedgerRow = { project: "kite-shop", steps: null, commitsToday: 3 };
    expect(countIn(row, "lamp", 280, LEDGER_WIDTH)).toBe(3 * 2);
    const surface = ledgerSurface([row]);
    expect(colourAt(surface, RIGHT_EDGE - 1, FIRST_ROW_TOP + 3)).toBe("lamp");
  });

  it("caps the dots and writes the rest as a tiny +N in sand", () => {
    const row: LedgerRow = { project: "kite-shop", steps: null, commitsToday: COMMIT_DOTS_AT_MOST + 5 };
    expect(countIn(row, "lamp", 280, LEDGER_WIDTH)).toBe(COMMIT_DOTS_AT_MOST * 2);
    const surface = ledgerSurface([row]);
    const sandAtRight = [...Array(12).keys()].some((offset) => {
      for (let y = FIRST_ROW_TOP + 1; y < FIRST_ROW_TOP + 6; y += 1) if (colourAt(surface, RIGHT_EDGE - 1 - offset, y) === "sand") return true;
      return false;
    });
    expect(sandAtRight).toBe(true);
  });

  it("shows one dim dot for no commits, and nothing when there's no count", () => {
    expect(countIn({ project: "a", steps: null, commitsToday: 0 }, "stone", 280, LEDGER_WIDTH)).toBe(2);
    expect(countIn({ project: "a", steps: null, commitsToday: 0 }, "lamp", 280, LEDGER_WIDTH)).toBe(0);
    expect(countIn({ project: "a", steps: null, commitsToday: null }, "stone", 280, LEDGER_WIDTH)).toBe(0);
  });
});

describe("a row that waits on the owner", () => {
  const ledger = [
    { project: "kite-shop", steps: null, commitsToday: 1 },
    { project: "tide-tables", steps: null, commitsToday: 1 },
    { project: "paper-boats", steps: null, commitsToday: 1 },
  ];

  it("is read from the answer: a waiting question, or a chat approval", () => {
    const answer = {
      ledger,
      projects: [
        { project: "kite-shop", waiting: [{ kind: "decision" }] },
        { project: "tide-tables", waiting: [] },
      ],
      approvalsWaiting: ["paper-boats"],
    };
    expect(ledgerRowsFrom(answer).map((row) => row.waitsOnYou === true)).toEqual([true, false, true]);
    expect(ledgerRowsFrom({ ledger, projects: "nonsense", approvalsWaiting: [7] }).some((row) => row.waitsOnYou)).toBe(false);
  });

  it('gets a mini red "!" left of its name, and says so in words', () => {
    const surface = ledgerSurface([{ ...ledger[0], waitsOnYou: true }, ledger[1]]);
    expect(colourAt(surface, 3, FIRST_ROW_TOP)).toBe("ember");
    expect(colourAt(surface, 3, FIRST_ROW_TOP + 6)).toBe("ember");
    expect(colourAt(surface, 3, FIRST_ROW_TOP + 11)).not.toBe("ember");
    expect(describeLedger([{ ...ledger[0], waitsOnYou: true }])).toBe("Ledger. kite-shop: no plan, 1 commit today, waiting on you.");
  });

  it("writes no plan in mist, brighter than before", () => {
    const surface = ledgerSurface([{ project: "a", steps: null, commitsToday: null }]);
    let mist = 0;
    for (let x = 104; x < 150; x += 1) for (let y = FIRST_ROW_TOP; y < FIRST_ROW_TOP + 7; y += 1) if (colourAt(surface, x, y) === "mist") mist += 1;
    expect(mist).toBeGreaterThan(10);
  });
});
