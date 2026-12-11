import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WakeableHouseEntry } from "../../config/houses";
import { commitsToday, readLedger } from "../../scripts/hub/ledger";
import { colourAt } from "../../lib/village/engine";
import { describeLedger, ledgerHeight, ledgerRowsFrom, ledgerSurface, LEDGER_WIDTH, type LedgerRow } from "../../lib/village/ledger";

// Trying to break step 44's ledger. Every folder and repo is a throwaway in tmp.

const scratch: string[] = [];
afterEach(() => {
  for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratchFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-ledger-break-"));
  scratch.push(folder);
  return folder;
}

function git(folder: string, args: string[], env: Record<string, string> = {}): void {
  execFileSync("git", ["-C", folder, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    stdio: "ignore",
    env: { ...process.env, ...env },
  });
}

const house = (project: string, folders: string[] = []): WakeableHouseEntry =>
  ({ project, lot: "a lot", build: "brick office", sign: "blue arrow", props: [], folders }) as unknown as WakeableHouseEntry;

const places = (plansFolder: string, houses: WakeableHouseEntry[]) => ({ plansFolder, hubFolder: plansFolder, houses });

describe("odd project folders", () => {
  it("a repo with no commits at all gives no error, and never a made-up count", () => {
    const repo = scratchFolder();
    git(repo, ["init", "-q"]);
    expect([0, null]).toContain(commitsToday(repo));
  });

  it("commits dated yesterday aren't today's", () => {
    const repo = scratchFolder();
    git(repo, ["init", "-q"]);
    const yesterday = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
    git(repo, ["commit", "-q", "--allow-empty", "-m", "old"], { GIT_AUTHOR_DATE: yesterday, GIT_COMMITTER_DATE: yesterday });
    git(repo, ["commit", "-q", "--allow-empty", "-m", "new"]);
    expect(commitsToday(repo)).toBe(1);
  });

  it("a git worktree (where .git is a file) still counts", () => {
    const repo = scratchFolder();
    git(repo, ["init", "-q"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
    const tree = join(scratchFolder(), "tree");
    git(repo, ["worktree", "add", "-q", tree]);
    expect(commitsToday(tree)).toBe(1);
  });

  it("a house whose folder is gone, or isn't a repo, gets a plain row, not an error", () => {
    const plans = scratchFolder();
    const notRepo = scratchFolder();
    const rows = readLedger(places(plans, [house("gone", [join(plans, "never-was")]), house("plain", [notRepo])]));
    expect(rows).toEqual([
      { project: "gone", steps: null, commitsToday: null },
      { project: "plain", steps: null, commitsToday: null },
    ]);
  });

  it("a project folder that is a broken link gets a plain row", () => {
    const plans = scratchFolder();
    symlinkSync(join(plans, "nowhere"), join(plans, "dangling"));
    mkdirSync(join(plans, "real"));
    const rows = readLedger(places(plans, [house("dangling"), house("real")]), () => null);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.steps === null && row.commitsToday === null)).toBe(true);
  });

  it("a plan whose only steps are under Later, or that has none, shows no plan rather than 0/0", () => {
    const plans = scratchFolder();
    mkdirSync(join(plans, "later-only"));
    writeFileSync(join(plans, "later-only", "PLAN.md"), "# X\n\n## Later\n- [ ] **Step 1: Someday**\n  - **Status:** not started\n");
    mkdirSync(join(plans, "empty"));
    writeFileSync(join(plans, "empty", "PLAN.md"), "");
    const rows = readLedger(places(plans, [house("later-only"), house("empty")]), () => null);
    expect(rows.map((row) => row.steps)).toEqual([null, null]);
  });
});

describe("rows from a refresh's answer", () => {
  it("drops 0/0, more done than total, negative, fractional and string counts instead of drawing them", () => {
    const rows = ledgerRowsFrom({
      ledger: [
        { project: "a", steps: { done: 0, total: 0 }, commitsToday: 0 },
        { project: "b", steps: { done: 5, total: 3 }, commitsToday: -1 },
        { project: "c", steps: { done: 1.5, total: 3 }, commitsToday: 2.5 },
        { project: "d", steps: { done: "1", total: "3" }, commitsToday: "4" },
        { project: "   ", steps: { done: 1, total: 1 }, commitsToday: 1 },
        null,
        "e",
      ],
    });
    expect(rows).toEqual([
      { project: "a", steps: null, commitsToday: 0 },
      { project: "b", steps: null, commitsToday: null },
      { project: "c", steps: null, commitsToday: null },
      { project: "d", steps: null, commitsToday: null },
    ]);
  });
});

describe("thirty projects", () => {
  const rows: LedgerRow[] = Array.from({ length: 30 }, (_, i) => ({
    project: `project-number-${String(i).padStart(2, "0")}-with-a-long-name`,
    steps: i % 3 === 0 ? null : { done: i % 7, total: 7 },
    commitsToday: i % 4 === 0 ? null : i * 37,
  }));

  it("draws all thirty rows inside the surface, the last one included", () => {
    const surface = ledgerSurface(rows);
    expect(surface.width).toBe(LEDGER_WIDTH);
    expect(surface.height).toBe(ledgerHeight(rows));
    expect(ledgerHeight(rows) - ledgerHeight(rows.slice(1))).toBeGreaterThan(0);
    expect(describeLedger(rows).split(". ").length).toBe(31);
  });

  it("reads thirty houses' folders, in street order, counting each folder once", () => {
    const plans = scratchFolder();
    const names = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? `Proj${i}` : `proj${i}`));
    for (const name of names) {
      mkdirSync(join(plans, name));
      writeFileSync(join(plans, name, "PLAN.md"), "# P\n- [x] **Step 1: A**\n  - **Status:** done\n- [ ] **Step 2: B**\n  - **Status:** current\n");
    }
    const counted: string[] = [];
    const ledger = readLedger(places(plans, names.map((name) => house(name))), (folder) => {
      counted.push(folder);
      return 1;
    });
    expect(ledger).toHaveLength(30);
    expect(ledger.map((row) => row.project)).toEqual(names);
    expect(new Set(counted).size).toBe(counted.length);
    expect(ledger.every((row) => row.steps?.done === 1 && row.steps.total === 2)).toBe(true);
  });

  it("a five-digit commit count still fits, leaving the right edge as it was", () => {
    const busy = ledgerSurface([{ project: "busy", steps: { done: 1, total: 1 }, commitsToday: 99999 }]);
    const quiet = ledgerSurface([{ project: "busy", steps: { done: 1, total: 1 }, commitsToday: null }]);
    // The count ends under the end of its heading, with the panel's margin and frame clear after it.
    for (let x = LEDGER_WIDTH - 8; x < LEDGER_WIDTH; x += 1) {
      for (let y = 0; y < busy.height; y += 1) expect(colourAt(busy, x, y)).toBe(colourAt(quiet, x, y));
    }
  });
});
