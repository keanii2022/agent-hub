import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startingStreet } from "../../config/houses";
import {
  CLASSROOM_HOUSE,
  foldersToMoveIn,
  foldersToSwapIn,
  houseListOf,
  liveStreet,
  moveIn,
  moveOut,
  projectFoldersUnder,
  projectsFoldersFrom,
  readStreet,
  streetFileOf,
  swapHouse,
} from "../../lib/hub/street-file";

let home: string;
let projects: string;
let file: string;

function project(name: string, where: string = projects): string {
  const folder = join(where, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "PLAN.md"), "a project\n");
  return folder;
}

const names = (street: readonly { project: string }[]) => street.map((house) => house.project);

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "street-"));
  projects = join(home, "Projects");
  mkdirSync(projects);
  file = streetFileOf(join(home, "data", "hub.db"));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("where the projects are", () => {
  it("is the setting, else the plans folder, else Projects in the home folder", () => {
    expect(projectsFoldersFrom({ HUB_PROJECTS_FOLDERS: `/one${delimiter}/two` }, home)).toEqual(["/one", "/two"]);
    expect(projectsFoldersFrom({ HUB_PROJECTS_FOLDERS: "" }, home)).toEqual([]);
    expect(projectsFoldersFrom({ HUB_PLANS_FOLDER: "/plans" }, home)).toEqual(["/plans"]);
    expect(projectsFoldersFrom({}, home)).toEqual([join(home, "Projects")]);
  });

  it("keeps the street next to the hub's record", () => {
    expect(file).toBe(join(home, "data", "street.json"));
  });
});

describe("the folders the \"+\" offers", () => {
  it("offers only folders that look like a project: a repo, a plan, a CLAUDE.md or a package.json", () => {
    project("planned");
    mkdirSync(join(projects, "repo", ".git"), { recursive: true });
    mkdirSync(join(projects, "Archive"));
    writeFileSync(join(projects, "Archive", "old-project.zip"), "zip\n");
    mkdirSync(join(projects, "loose-notes"));
    writeFileSync(join(projects, "loose-notes", "README.md"), "just notes\n");
    expect(names(projectFoldersUnder([projects]))).toEqual(["planned", "repo"]);
  });

  it("offers each project folder by name, and skips scratch, dot and group folders", () => {
    project("kite-shop");
    project("Alpha");
    project("scratch-2026-12-07");
    project(".hidden");
    writeFileSync(join(projects, "notes.txt"), "not a folder\n");
    const group = join(projects, "ventures");
    project("inside-a-group", group);
    project("another-inside", group);
    expect(projectFoldersUnder([projects])).toEqual([
      { project: "Alpha", folder: join(projects, "Alpha") },
      { project: "kite-shop", folder: join(projects, "kite-shop") },
    ]);
  });

  it("follows a link into a group folder, as the owner's Projects folder has them", () => {
    const group = join(home, "Groups", "games");
    const linked = project("pixel-bakery", group);
    project("other-game", group);
    symlinkSync(linked, join(projects, "pixel-bakery"));
    expect(projectFoldersUnder([projects])).toEqual([{ project: "pixel-bakery", folder: join(projects, "pixel-bakery") }]);
  });

  it("takes the first folder of a name across several projects folders, and a missing folder offers nothing", () => {
    const second = join(home, "More");
    project("kite-shop");
    project("kite-shop", second);
    project("only-here", second);
    expect(projectFoldersUnder([projects, second, join(home, "gone")])).toEqual([
      { project: "kite-shop", folder: join(projects, "kite-shop") },
      { project: "only-here", folder: join(second, "only-here") },
    ]);
  });

  it("never offers the hub's own folder, and drops it from a saved street", () => {
    project("agent-hub");
    project("kite-shop");
    expect(names(foldersToMoveIn(readStreet(file, [projects]), [projects]))).toEqual(["kite-shop"]);
    expect(moveIn(file, join(projects, "agent-hub"), [projects])).toMatchObject({ moved: false });
    mkdirSync(join(home, "data"));
    writeFileSync(file, JSON.stringify({ street: [{ project: "agent-hub" }, { project: "boxcutter" }] }));
    expect(readStreet(file, [projects])).toEqual([{ project: "boxcutter" }]);
  });

  it("never offers a project named classroom: the phone's report card alert owns that name", () => {
    const classroom = project(CLASSROOM_HOUSE);
    project("kite-shop");
    expect(names(foldersToMoveIn(readStreet(file, [projects]), [projects]))).toEqual(["kite-shop"]);
    expect(moveIn(file, classroom, [projects])).toMatchObject({ moved: false });
    expect(names(foldersToSwapIn(readStreet(file, [projects]), "boxcutter", [projects]))).not.toContain(CLASSROOM_HOUSE);
    mkdirSync(join(home, "data"));
    writeFileSync(file, JSON.stringify({ street: [{ project: CLASSROOM_HOUSE }, { project: "boxcutter" }] }));
    expect(readStreet(file, [projects])).toEqual([{ project: "boxcutter" }]);
  });

  it("leaves out the houses already on the street", () => {
    project("kite-shop");
    project("boxcutter");
    expect(names(foldersToMoveIn(readStreet(file, [projects]), [projects]))).toEqual(["kite-shop"]);
  });
});

describe("moving houses in and out", () => {
  it("starts as the starting street, and a garbled file counts as no file", () => {
    expect(names(readStreet(file, [projects]))).toEqual(startingStreet);
    mkdirSync(join(home, "data"));
    writeFileSync(file, "{ not json");
    expect(names(readStreet(file, [projects]))).toEqual(startingStreet);
    writeFileSync(file, JSON.stringify({ street: [{ project: "kite-shop" }, { nope: 1 }, { project: "kite-shop" }] }));
    expect(readStreet(file, [projects])).toEqual([{ project: "kite-shop" }]);
  });

  it("moves an offered folder onto the next lot, and the street is the same after a restart", () => {
    const kiteShop = project("kite-shop");
    const moving = moveIn(file, kiteShop, [projects]);
    expect(moving).toEqual({ moved: true, street: [...startingStreet.map((name) => ({ project: name })), { project: "kite-shop", folder: kiteShop }] });
    expect(readStreet(file, [projects])).toEqual(moving.moved && moving.street);
    expect(houseListOf(readStreet(file, [projects])).at(-2)).toMatchObject({ project: "kite-shop", lot: "left of the lower street" });
  });

  it("moves a house out, closing the gap, and leaves its folder alone", () => {
    const boxcutter = project("boxcutter");
    expect(moveOut(file, "boxcutter", [projects])).toMatchObject({ moved: true });
    expect(names(readStreet(file, [projects]))).toEqual(startingStreet.filter((name) => name !== "boxcutter"));
    expect(readFileSync(join(boxcutter, "PLAN.md"), "utf8")).toBe("a project\n");
    expect(moveIn(file, boxcutter, [projects])).toMatchObject({ moved: true });
    expect(names(readStreet(file, [projects])).at(-1)).toBe("boxcutter");
  });

  it("refuses, with nothing moved, a folder the \"+\" does not offer or a house not on the street", () => {
    project("boxcutter");
    const scratch = project("scratch-pad");
    expect(moveIn(file, join(projects, "boxcutter"), [projects])).toMatchObject({ moved: false });
    expect(moveIn(file, scratch, [projects])).toMatchObject({ moved: false });
    expect(moveIn(file, join(home, "elsewhere"), [projects])).toMatchObject({ moved: false });
    expect(moveOut(file, "kite-shop", [projects])).toEqual({ moved: false, reason: "kite-shop has no house on the street, so nothing moved." });
    expect(names(readStreet(file, [projects]))).toEqual(startingStreet);
  });

  it("the street has no cap: past the village's lots a house still moves in and stays on the list", () => {
    moveIn(file, project("kite-shop"), [projects]);
    moveIn(file, project("lamp-post"), [projects]);
    const pixelBakery = project("pixel-bakery");
    expect(names(foldersToMoveIn(readStreet(file, [projects]), [projects]))).toContain("pixel-bakery");
    expect(moveIn(file, pixelBakery, [projects])).toMatchObject({ moved: true });
    expect(names(readStreet(file, [projects]))).toContain("pixel-bakery");
    expect(moveOut(file, "pixel-bakery", [projects])).toMatchObject({ moved: true });
  });

  it("a full street still swaps a house for one off the street, on the same lot", () => {
    moveIn(file, project("kite-shop"), [projects]);
    moveIn(file, project("lamp-post"), [projects]);
    const pixelBakery = project("pixel-bakery");
    const street = readStreet(file, [projects]);
    const lotBefore = houseListOf(street).find((house) => "project" in house && house.project === "kite-shop")?.lot;
    expect(names(foldersToSwapIn(street, "kite-shop", [projects]))).toEqual(["pixel-bakery"]);
    expect(swapHouse(file, "kite-shop", pixelBakery, [projects])).toMatchObject({ moved: true });
    const after = readStreet(file, [projects]);
    expect(names(after)).toEqual(names(street).map((name) => (name === "kite-shop" ? "pixel-bakery" : name)));
    expect(houseListOf(after).find((house) => "project" in house && house.project === "pixel-bakery")?.lot).toBe(lotBefore);
  });

  it("refuses a swap for a house on the street, a project not on it, or a folder it doesn't offer", () => {
    const boxcutter = project("boxcutter");
    const kiteShop = project("kite-shop");
    expect(swapHouse(file, "demo-day", boxcutter, [projects])).toMatchObject({ moved: false });
    expect(swapHouse(file, "nobody", kiteShop, [projects])).toMatchObject({ moved: false });
    expect(swapHouse(file, "demo-day", join(home, "elsewhere"), [projects])).toMatchObject({ moved: false });
    expect(names(readStreet(file, [projects]))).toEqual(startingStreet);
  });

  it("the live street reads the settings fresh each time", () => {
    const environment = { HUB_DATABASE_PATH: join(home, "data", "hub.db"), HUB_PROJECTS_FOLDERS: projects };
    const kiteShop = project("kite-shop");
    const live = liveStreet(environment);
    expect(names(live.street)).toEqual(startingStreet);
    moveIn(live.file, kiteShop, live.projectsFolders);
    expect(names(liveStreet(environment).street).at(-1)).toBe("kite-shop");
  });
});
