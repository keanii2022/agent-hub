import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WakeableHouseEntry } from "../../config/houses";
import { PLAN_FILE, readWhiteboards } from "../../app/api/clipboard/plans-on-disk";
import { WHITEBOARD_LINES_AT_MOST, whiteboardLinesOf } from "../../lib/village/clipboard";

// Every plan here is invented. The home folder is a scratch folder, so no
// test ever looks in the owner's own projects.

const kitePlan = [
  "# Kite shop",
  "- [x] **Step 1: Shop window**",
  "  - **Status:** done",
  "- [ ] **Step 2: Paper tails**",
  "  - **Status:** not started",
  "- [ ] **Step 3: String spools**",
  "  - **Status:** current",
  "- [ ] **Step 4: Windy-day sale**",
  "  - **Status:** not started",
  "",
].join("\n");

const longPlan = Array.from({ length: 9 }, (_, index) =>
  [`### ${index + 1}. Chapter ${index + 1}`, "", `**Status:** ${index < 2 ? "done" : "not started"}`, ""].join("\n"),
).join("\n");

const finishedPlan = "### 1. Only step\n\n**Status:** done\n";

describe("the whiteboard's lines, from a plan's words", () => {
  it("lists the steps still to do, the one being worked on first and marked, then the rest in plan order", () => {
    expect(whiteboardLinesOf(kitePlan)).toEqual([
      { number: "3", name: "String spools", isCurrent: true },
      { number: "2", name: "Paper tails", isCurrent: false },
      { number: "4", name: "Windy-day sale", isCurrent: false },
    ]);
  });

  it("stops at five lines", () => {
    const lines = whiteboardLinesOf(longPlan)!;
    expect(lines).toHaveLength(WHITEBOARD_LINES_AT_MOST);
    expect(lines.map((line) => line.number)).toEqual(["3", "4", "5", "6", "7"]);
    expect(lines.some((line) => line.isCurrent)).toBe(false);
  });

  it("is an empty list for a finished plan, and nothing at all for words with no steps", () => {
    expect(whiteboardLinesOf(finishedPlan)).toEqual([]);
    expect(whiteboardLinesOf("# Notes\n\nJust some thoughts.\n")).toBeNull();
    expect(whiteboardLinesOf("")).toBeNull();
  });
});

const made: string[] = [];

function scratchFolder(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-whiteboards-"));
  made.push(folder);
  for (const [path, words] of Object.entries(files)) {
    mkdirSync(join(folder, path, ".."), { recursive: true });
    writeFileSync(join(folder, path), words);
  }
  return folder;
}

function everythingUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

function fingerprintOf(folder: string): Record<string, string> {
  const prints: Record<string, string> = {};
  for (const path of [folder, ...everythingUnder(folder)]) {
    const facts = lstatSync(path);
    const bytes = facts.isFile() ? createHash("sha256").update(readFileSync(path)).digest("hex") : "not a file";
    prints[relative(folder, path)] = `${bytes} ${facts.size} ${facts.mtimeMs} ${facts.mode}`;
  }
  return prints;
}

function setModes(folder: string, folderMode: number, fileMode: number): void {
  for (const path of [folder, ...everythingUnder(folder)]) {
    chmodSync(path, lstatSync(path).isDirectory() ? folderMode : fileMode);
  }
}

afterEach(() => {
  for (const folder of made.splice(0)) {
    setModes(folder, 0o755, 0o644);
    rmSync(folder, { recursive: true, force: true });
  }
});

function house(project: string, more: Partial<Exclude<WakeableHouseEntry, { forSale: true }>> = {}): WakeableHouseEntry {
  return {
    project,
    lot: "left of the upper street",
    build: "brick office",
    sign: "green tick marquee",
    props: [],
    data: "demo",
    ...more,
  } as WakeableHouseEntry;
}

describe("H3: each house's whiteboard, read from its own plan", () => {
  it("reads the house's project in the plans folder first, then its run folder, then the folders it lists", () => {
    const home = scratchFolder({
      [`plans/kites/${PLAN_FILE}`]: kitePlan,
      [`plans/books/${PLAN_FILE}`]: "no steps in here",
      [`Projects/books/${PLAN_FILE}`]: longPlan,
      [`Work/boats/${PLAN_FILE}`]: finishedPlan,
    });
    const houses = [
      house("kites", { folders: ["~/Projects/kites-elsewhere"] }),
      house("books", { folders: ["~/Projects/books"] }),
      house("boats", { wake: { kind: "claude session", folder: join(home, "Work/boats"), prompt: "go" } }),
      { forSale: true, lot: "left of the lower street" } as WakeableHouseEntry,
    ];
    const boards = readWhiteboards({ plansFolder: join(home, "plans"), hubFolder: process.cwd(), houses, home });
    expect(boards.map((board) => board.project)).toEqual(["kites", "books", "boats"]);
    expect(boards[0].lines).toEqual(whiteboardLinesOf(kitePlan));
    expect(boards[1].lines).toEqual(whiteboardLinesOf(longPlan));
    expect(boards[2].lines).toEqual([]);
  });

  it("no plan found: the board has no lines, and the other houses still get theirs", () => {
    const home = scratchFolder({ [`Projects/kites/${PLAN_FILE}`]: kitePlan, [`private/${PLAN_FILE}`]: kitePlan });
    const houses = [
      house("lost", { folders: ["~/Projects/nowhere"] }),
      house("hidden", { folders: ["~/private"] }),
      house("bare"),
      house("kites", { folders: ["~/Projects/kites"] }),
    ];
    expect(readWhiteboards({ plansFolder: null, hubFolder: process.cwd(), houses, home })).toEqual([
      { project: "lost", lines: null },
      { project: "hidden", lines: null },
      { project: "bare", lines: null },
      { project: "kites", lines: whiteboardLinesOf(kitePlan) },
    ]);
  });

  it("never writes: every file is unchanged after many reads, and a folder it can't write to reads the same", () => {
    const home = scratchFolder({ [`Projects/kites/${PLAN_FILE}`]: kitePlan, [`plans/books/${PLAN_FILE}`]: longPlan });
    const places = {
      plansFolder: join(home, "plans"),
      hubFolder: process.cwd(),
      houses: [house("kites", { folders: ["~/Projects/kites"] }), house("books"), house("lost")],
      home,
    };
    const before = fingerprintOf(home);
    const firstRead = readWhiteboards(places);
    for (let read = 0; read < 5; read += 1) readWhiteboards(places);
    expect(fingerprintOf(home)).toEqual(before);

    setModes(home, 0o555, 0o444);
    expect(() => writeFileSync(join(home, "Projects/kites", PLAN_FILE), "changed")).toThrow();
    expect(readWhiteboards(places)).toEqual(firstRead);
    expect(readFileSync(join(home, "Projects/kites", PLAN_FILE), "utf8")).toBe(kitePlan);
  });
});
