import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { recentMoves } from "../../lib/money/lanes";
import { moveToTrash, shelfCapFrom, shelfFolderOf, shelfTrimOf, trimShelf, type ShelfFile } from "../../lib/money/shelf";
import { phoneReadOf } from "../../scripts/hub/phone-reads";
import { phoneShelfOf } from "../../scripts/hub/phone-shelf";
import type { ChatDesk } from "../../scripts/hub/talk-to-house";
import { runOnce, runReportOf, schoolPromptOf, type ClaudeRun } from "../../scripts/money/run";
import { setUpMoneyFolder } from "../../scripts/money/setup";
import { shelfUseWordsOf, sizeWordsOf } from "../../phone/shelf.js";

const made: string[] = [];
const MB = 1024 * 1024;

function freshFolder(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  made.push(folder);
  return folder;
}

/** A crew whose only lane has nothing left for the crew, so a run is school. */
function idleCrew(): string {
  const folder = freshFolder("money-shelf-");
  setUpMoneyFolder(folder);
  writeFileSync(join(folder, "lanes", "ai-crew-starter-kit.md"), "# AI crew starter kit\n\nStatus: planning\n\n## To do\n- [x] maya: look\n- [ ] keani: sign up\n");
  return folder;
}

function put(shelf: string, path: string, bytes: number, daysAgo: number): void {
  const file = join(shelf, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "x".repeat(bytes));
  const at = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  utimesSync(file, at, at);
}

const file = (part: ShelfFile["part"], path: string, bytes: number, changedMs: number): ShelfFile => ({ part, path: `${part}/${path}`, bytes, changedMs });

afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the shelf's cap", () => {
  it("drops summarized research first, then the oldest research, and never summaries or made work", () => {
    const files = [
      file("learned", "cold-calling.md", 10, 5),
      file("made", "cover.svg", 10, 1),
      file("research", "cold-calling/old.md", 30, 1),
      file("research", "cold-calling/new.md", 30, 9),
      file("research", "blender/first.md", 30, 2),
      file("research", "blender/second.md", 30, 3),
    ];
    expect(shelfTrimOf(files, 1000)).toMatchObject({ drop: [], usedBytes: 140, overCap: false });
    expect(shelfTrimOf(files, 80)).toMatchObject({ drop: ["research/cold-calling/old.md", "research/cold-calling/new.md"], usedAfterBytes: 80, overCap: false });
    expect(shelfTrimOf(files, 40).drop).toEqual(["research/cold-calling/old.md", "research/cold-calling/new.md", "research/blender/first.md", "research/blender/second.md"]);
    expect(shelfTrimOf(files, 15)).toMatchObject({ usedAfterBytes: 20, overCap: true });
  });

  it("reads its cap in MB from the setting, 500 MB by default", () => {
    expect(shelfCapFrom({})).toBe(500 * MB);
    expect(shelfCapFrom({ HUB_SHELF_CAP_MB: "2" })).toBe(2 * MB);
    expect(shelfCapFrom({ HUB_SHELF_CAP_MB: "lots" })).toBe(500 * MB);
  });

  it("moves what it drops to the Trash and keeps the shelf under the cap", () => {
    const shelf = shelfFolderOf(idleCrew());
    put(shelf, "learned/blender.md", 100, 1);
    put(shelf, "made/scene.py", 100, 1);
    put(shelf, "research/blender/a.md", 400, 3);
    put(shelf, "research/sales/b.md", 400, 2);
    const trashed: string[] = [];
    const trim = trimShelf(shelf, 700, (path) => {
      trashed.push(path);
      rmSync(path);
      return true;
    });
    expect(trashed).toEqual([join(shelf, "research", "blender", "a.md")]);
    expect(trim).toMatchObject({ usedAfterBytes: 600, overCap: false });
    expect(existsSync(join(shelf, "research", "sales", "b.md"))).toBe(true);
  });

  it("counts what didn't reach the Trash as still there", () => {
    const shelf = shelfFolderOf(idleCrew());
    put(shelf, "research/sales/b.md", 400, 2);
    expect(trimShelf(shelf, 100, () => false)).toMatchObject({ drop: [], usedAfterBytes: 400, overCap: true });
  });

  it("moves a file into ~/.Trash without clobbering one of the same name", () => {
    const home = freshFolder("money-home-");
    const first = join(home, "note.md");
    const second = join(home, "again", "note.md");
    mkdirSync(dirname(second));
    writeFileSync(first, "one");
    writeFileSync(second, "two");
    expect(moveToTrash(first, home)).toBe(true);
    expect(moveToTrash(second, home)).toBe(true);
    expect(existsSync(first) || existsSync(second)).toBe(false);
    expect(readdirSync(join(home, ".Trash"))).toHaveLength(2);
  });
});

describe("school runs", () => {
  it("saves only shelf paths the crew may write", () => {
    const report = runReportOf(
      "SHELF: learned/cold-calling.md\nOpen with who you are.\nEND FILE\nSHELF: ../escape.md\nno\nEND FILE\nSHELF: research/a/../../b.md\nno\nEND FILE\nSHELF: made/scene.py\nimport bpy\nEND FILE\nMOVED: x",
    );
    expect(report.shelf.map((saved) => saved.name)).toEqual(["learned/cold-calling.md", "made/scene.py"]);
  });

  it("with no lane to-do, learns into the crew library, takes turns, and trims the library after", () => {
    const folder = idleCrew();
    const shelf = shelfFolderOf(folder);
    const library = join(folder, "library");
    put(library, "neo/research/blender/old.md", 2 * MB, 10);
    put(library, "neo/summaries/blender.md", 10, 10);
    writeFileSync(join(shelf, "direction.md"), "Learn cold calling next.\n");
    let seen: readonly string[] = [];
    const claude: ClaudeRun = (_folder, args) => {
      seen = args;
      return {
        ok: true,
        said: "SHELF: research/cold-calling/source.md\nhttps://example.com\nEND FILE\nSHELF: learned/cold-calling.md\n# Cold calling\nSay who you are first.\nEND FILE\nMOVED: Maya learned how to open a cold call.",
        costUsd: 0.1,
      };
    };
    const trashed: string[] = [];
    const trash = (path: string) => {
      trashed.push(path);
      rmSync(path);
      return true;
    };
    const at = new Date("2026-12-14T15:00:00Z");
    const outcome = runOnce({ folder, claude, powered: () => true, now: () => at, library, libraryCapBytes: MB, trash });
    expect(outcome).toMatchObject({ ran: true, said: "Maya learned how to open a cold call.", move: { lane: "shelf", who: "maya", ok: true } });
    expect(seen.at(-1)).toContain("Learn cold calling next.");
    expect(seen.join(" ")).toContain("never make an account or type a password");
    expect(readFileSync(join(library, "maya", "summaries", "cold-calling.md"), "utf8")).toContain("Say who you are first.");
    expect(trashed.sort()).toEqual([join(library, "maya", "research", "cold-calling", "source.md"), join(library, "neo", "research", "blender", "old.md")]);
    expect(readFileSync(join(library, "maya", "learned.md"), "utf8")).toBe(
      "\n## 2026-12-14 cold-calling\nMaya learned how to open a cold call.\n\nSaved: research/cold-calling/source.md, summaries/cold-calling.md\n",
    );
    expect(existsSync(join(shelf, "learned", "cold-calling.md"))).toBe(false);

    runOnce({ folder, claude: () => ({ ok: false, said: "", costUsd: null }), powered: () => true, now: () => new Date(at.getTime() + 1), library, trash });
    expect(recentMoves(folder, 2).map((move) => move.who)).toEqual(["neo", "maya"]);
    expect(existsSync(join(library, "neo", "learned.md"))).toBe(false);
    expect(schoolPromptOf(folder, library)).toContain("cold-calling.md");
  });
});

describe("the shelf on the phone", () => {
  it("lists learned, made and research newest first, with the room used and a flag when it can't trim itself under the cap", () => {
    const folder = idleCrew();
    const shelf = shelfFolderOf(folder);
    put(shelf, "made/cover.svg", 50, 1);
    put(shelf, "research/blender/a.md", 50, 4);
    writeFileSync(join(shelf, "learned", "blender.md"), "# Blender\n\n- Start from the default cube.\n");
    utimesSync(join(shelf, "learned", "blender.md"), new Date(Date.now() - 3 * 86_400_000), new Date(Date.now() - 3 * 86_400_000));
    put(shelf, "learned/writing.md", 10, 1);

    const read = phoneShelfOf(folder, MB);
    expect(read).toMatchObject({ set: true, capBytes: MB, overCap: false });
    expect(read.usedBytes).toBeGreaterThan(110);
    expect(read.learned.items.map((item) => item.name)).toEqual(["writing.md", "blender.md"]);
    expect(read.learned.items[1].gist).toBe("Start from the default cube.");
    expect(read.made.items).toEqual([expect.objectContaining({ name: "cover.svg", bytes: 50, gist: null })]);
    expect(read.research.items[0].name).toBe("blender/a.md");
    expect(phoneShelfOf(folder, 60).overCap).toBe(true);
    expect(phoneShelfOf(join(folder, "nowhere"), MB)).toMatchObject({ set: false, usedBytes: 0 });

    const desk = () => ({ environment: { HUB_MONEY_FOLDER: folder, HUB_SHELF_CAP_MB: "1" } }) as unknown as ChatDesk;
    expect(phoneReadOf("GET", "/api/shelf", desk)).toEqual([200, read]);
    expect(phoneReadOf("POST", "/api/shelf", desk)).toBeNull();
  });

  it("says the room in plain sizes", () => {
    expect(sizeWordsOf(900)).toBe("900 B");
    expect(sizeWordsOf(120 * MB)).toBe("120 MB");
    expect(shelfUseWordsOf({ usedBytes: 120 * MB, capBytes: 500 * MB, overCap: false })).toBe("120 MB of 500 MB used.");
    expect(shelfUseWordsOf({ usedBytes: 600 * MB, capBytes: 500 * MB, overCap: true })).toContain("Over the cap");
  });
});
