import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WakeableHouseEntry } from "../../config/houses";
import { commitsToday, readLedger } from "../../scripts/hub/ledger";
import { colourAt } from "../../lib/village/engine";
import { LEDGER_WIDTH, crewWindowFrom, describeLedger, ledgerHeight, ledgerRowsFrom, ledgerSurface, type LedgerRow } from "../../lib/village/ledger";

// Every plan, folder and repo here is invented and lives in a scratch folder.

const kitePlan = [
  "# Kite shop",
  "- [x] **Step 1: Shop window**",
  "  - **Status:** done",
  "- [x] **Step 2: Paper tails**",
  "  - **Status:** done",
  "- [ ] **Step 3: String spools**",
  "  - **Status:** current",
  "",
  "## Later",
  "- [ ] **Step 9: A second shop**",
  "",
].join("\n");

const scratch: string[] = [];
afterEach(() => {
  for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratchFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-ledger-"));
  scratch.push(folder);
  return folder;
}

function folderWith(parent: string, name: string, plan?: string): string {
  const folder = join(parent, name);
  mkdirSync(folder, { recursive: true });
  if (plan !== undefined) writeFileSync(join(folder, "PLAN.md"), plan);
  return folder;
}

function git(folder: string, ...args: string[]): void {
  execFileSync("git", ["-C", folder, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });
}

function repoWithCommits(folder: string, count: number): void {
  git(folder, "init", "-q");
  for (let index = 0; index < count; index += 1) git(folder, "commit", "-q", "--allow-empty", "-m", `commit ${index}`);
}

const house = (project: string, folders: string[]): WakeableHouseEntry =>
  ({ project, lot: "a lot", build: "brick office", sign: "blue arrow", props: [], folders }) as unknown as WakeableHouseEntry;

describe("the ledger's rows, read from disk", () => {
  it("gives every project its step bar, leaving out the Later list, and counts today's commits in its repo", () => {
    const plans = scratchFolder();
    const kite = folderWith(plans, "kite-shop", kitePlan);
    repoWithCommits(kite, 3);
    folderWith(plans, "tide-tables");

    const houses = [house("kite-shop", []), house("tide-tables", [])];
    expect(readLedger({ plansFolder: plans, hubFolder: plans, houses })).toEqual([
      { project: "kite-shop", steps: { done: 2, total: 3 }, commitsToday: 3 },
      { project: "tide-tables", steps: null, commitsToday: null },
    ]);
  });

  it("follows the street: one row per house, in street order, and nothing else", () => {
    const home = scratchFolder();
    const bakery = folderWith(home, "bakery", "- [x] **Step 1: Oven**\n");
    const boats = folderWith(home, "paper-boats", kitePlan);

    const rows = readLedger({
      plansFolder: null,
      hubFolder: folderWith(home, "hub", "- [ ] **Step 1: Begin**\n"),
      houses: [house("paper-boats", [boats]), house("bakery-orders", [bakery]), { forSale: true, lot: "empty" } as unknown as WakeableHouseEntry],
      home,
    });

    expect(rows.map((row) => row.project)).toEqual(["paper-boats", "bakery-orders"]);
    expect(rows.find((row) => row.project === "bakery-orders")?.steps).toEqual({ done: 1, total: 1 });
    expect(rows.find((row) => row.project === "paper-boats")?.steps).toEqual({ done: 2, total: 3 });
  });

  it("counts each folder once per read, however many projects share it", () => {
    const plans = scratchFolder();
    const shared = folderWith(plans, "shared", kitePlan);
    const counted: string[] = [];
    readLedger(
      { plansFolder: null, hubFolder: shared, houses: [house("bakery-orders", [shared]), house("kite-shop", [shared])] },
      (folder) => {
        counted.push(folder);
        return 0;
      },
    );
    expect(counted).toEqual([shared]);
  });
});

describe("today's commits", () => {
  it("counts a repo's commits since midnight", () => {
    const repo = scratchFolder();
    repoWithCommits(repo, 2);
    expect(commitsToday(repo)).toBe(2);
  });

  it("gives no count for a folder that isn't a repo's own top, even inside one, or doesn't exist", () => {
    const repo = scratchFolder();
    repoWithCommits(repo, 1);
    expect(commitsToday(folderWith(repo, "inside"))).toBeNull();
    expect(commitsToday(join(repo, "nowhere"))).toBeNull();
  });

  it("gives no count when git fails, never an error", () => {
    const folder = scratchFolder();
    mkdirSync(join(folder, ".git"));
    expect(commitsToday(folder)).toBeNull();
  });
});

describe("the ledger's picture", () => {
  const rows: LedgerRow[] = [
    { project: "kite-shop", steps: { done: 2, total: 4 }, commitsToday: 3 },
    { project: "a-project-with-a-very-long-name", steps: null, commitsToday: null },
  ];

  it("reads only well-formed rows from a refresh's answer", () => {
    expect(ledgerRowsFrom({ ledger: [...rows, { project: "" }, { project: "x", steps: { done: 5, total: 2 }, commitsToday: -1 }] })).toEqual([
      ...rows,
      { project: "x", steps: null, commitsToday: null },
    ]);
    expect(ledgerRowsFrom("unreachable")).toEqual([]);
    expect(ledgerRowsFrom({ asOf: "now" })).toEqual([]);
  });

  it("draws one row per project in the village's palette, the bar filled by the steps done", () => {
    const surface = ledgerSurface(rows);
    expect(surface.height).toBe(ledgerHeight(rows));
    // The bar's first and last pixels: half done, so green at the start and the empty part at the end.
    expect(colourAt(surface, 105, 22)).toBe("grass");
    expect(colourAt(surface, 238, 22)).toBe("slate");
    expect(colourAt(surface, 0, 0)).toBe("ink");
  });

  it("lines the commit counts up on their last digit, under the end of their heading", () => {
    const rightmostInk = (surface: ReturnType<typeof ledgerSurface>, top: number): number => {
      for (let x = LEDGER_WIDTH - 2; x > 0; x -= 1) {
        for (let y = top; y < top + 7; y += 1) if (colourAt(surface, x, y) === "lamp" || colourAt(surface, x, y) === "sand") return x;
      }
      return -1;
    };
    const one = ledgerSurface([{ project: "a", steps: null, commitsToday: 7 }]);
    const many = ledgerSurface([{ project: "a", steps: null, commitsToday: 1234 }]);
    expect(rightmostInk(one, 19)).toBe(rightmostInk(many, 19));
    expect(rightmostInk(one, 5)).toBe(rightmostInk(one, 19));
  });

  it("says the ledger in words", () => {
    expect(describeLedger(rows)).toBe(
      "Ledger. kite-shop: 2 of 4 steps, 3 commits today. a-project-with-a-very-long-name: no plan.",
    );
  });
});

describe("the crew's share meter under the ledger (step 68)", () => {
  const rows = [{ project: "approval-desk", steps: { done: 3, total: 9 }, commitsToday: 2 }];

  it("reads the crew's window from the answer, and nothing from an answer without one", () => {
    expect(crewWindowFrom({ crewWindow: { used: 0.42, share: 0.6, resetsAt: 1797229800, paused: false } })).toEqual({ used: 0.42, share: 0.6, paused: false });
    expect(crewWindowFrom({})).toBeNull();
    expect(crewWindowFrom({ crewWindow: { used: 3, share: 0.6 } })).toBeNull();
  });

  it("adds one row for the meter, and says it out loud", () => {
    const meter = { used: 0.42, share: 0.6, paused: false };
    expect(ledgerHeight(rows, meter)).toBeGreaterThan(ledgerHeight(rows));
    expect(ledgerSurface(rows, meter).height).toBe(ledgerHeight(rows, meter));
    expect(describeLedger(rows, meter)).toMatch(/The crew has used 42% of this 5-hour window, out of a 60% share\.$/);
    expect(describeLedger(rows, { ...meter, used: 0.6, paused: true })).toMatch(/is resting\.$/);
  });
});
