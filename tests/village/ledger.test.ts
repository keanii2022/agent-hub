import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WakeableHouseEntry } from "../../config/houses";
import { commitsToday, readLedger } from "../../scripts/hub/ledger";
import { crewProjectFolders } from "../../lib/feed/translators/build-board-crew";
import { colourAt } from "../../lib/village/engine";
import { describeLedger, ledgerHeight, ledgerRowsFrom, ledgerSurface, type LedgerRow } from "../../lib/village/ledger";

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
  ({ project, lot: "a lot", build: "brick office", sign: "blue arrow", props: [], data: "demo", folders }) as unknown as WakeableHouseEntry;

describe("the ledger's rows, read from disk", () => {
  it("gives every project its step bar, leaving out the Later list, and counts today's commits in its repo", () => {
    const plans = scratchFolder();
    const kite = folderWith(plans, "kite-shop", kitePlan);
    repoWithCommits(kite, 3);
    folderWith(plans, "tide-tables");

    expect(readLedger({ plansFolder: plans, hubFolder: plans, houses: [], crewProjects: [] })).toEqual([
      { project: "kite-shop", steps: { done: 2, total: 3 }, commitsToday: 3 },
      { project: "tide-tables", steps: null, commitsToday: null },
    ]);
  });

  it("gives a row to houses, to crew projects without a house, and to projects the village only heard of", () => {
    const home = scratchFolder();
    const bakery = folderWith(home, "bakery", "- [x] **Step 1: Oven**\n");
    const boats = folderWith(home, "paper-boats", kitePlan);

    const rows = readLedger({
      plansFolder: null,
      hubFolder: folderWith(home, "hub", "- [ ] **Step 1: Begin**\n"),
      houses: [house("bakery-orders", [bakery]), { forSale: true, lot: "empty" } as unknown as WakeableHouseEntry],
      home,
      crewProjects: [{ project: "paper-boats", folder: boats }],
      otherProjects: ["phone-setup", "bakery-orders"],
    });

    expect(rows.map((row) => row.project)).toEqual(["agent-hub", "bakery-orders", "paper-boats", "phone-setup"]);
    expect(rows.find((row) => row.project === "bakery-orders")?.steps).toEqual({ done: 1, total: 1 });
    expect(rows.find((row) => row.project === "paper-boats")?.steps).toEqual({ done: 2, total: 3 });
    expect(rows.find((row) => row.project === "phone-setup")).toEqual({ project: "phone-setup", steps: null, commitsToday: null });
  });

  it("counts each folder once per read, however many projects share it", () => {
    const plans = scratchFolder();
    const shared = folderWith(plans, "shared", kitePlan);
    const counted: string[] = [];
    readLedger(
      { plansFolder: null, hubFolder: shared, houses: [house("bakery-orders", [shared])], crewProjects: [] },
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

describe("the crew file's projects without a house", () => {
  it("names each project once with its folder, leaving out what a house claims, and nothing for a missing file", () => {
    const home = scratchFolder();
    const file = join(home, "crew.json");
    writeFileSync(
      file,
      JSON.stringify({
        open: { a: { project: "demo-day", cwd: join(home, "demo-day-now") } },
        agents: {
          maya: { history: [{ project: "demo-day", cwd: join(home, "demo-day-old") }, { project: "year-2029", cwd: join(home, "year-2029") }] },
          mars: { history: [{ project: "bakery", cwd: join(home, "bakery", "src") }, { project: "no-folder" }] },
        },
      }),
    );

    expect(crewProjectFolders(file, { houses: [house("bakery-orders", ["~/bakery"])], home })).toEqual([
      { project: "demo-day", folder: join(home, "demo-day-now") },
      { project: "year-2029", folder: join(home, "year-2029") },
    ]);
    expect(crewProjectFolders(join(home, "missing.json"))).toEqual([]);
    expect(crewProjectFolders(null)).toEqual([]);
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

  it("says the ledger in words", () => {
    expect(describeLedger(rows)).toBe(
      "Ledger. kite-shop: 2 of 4 steps, 3 commits today. a-project-with-a-very-long-name: no plan.",
    );
  });
});
