import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HouseListError, listedFolder, signStyleOf, withHouseAdded } from "../../scripts/house-add/list-entry";

// `npm run house:add`, always pointed at a copy of the house list: the real
// one is never written here. Every folder and name is invented.

const REPO = join(import.meta.dirname, "..", "..");
const REAL_LIST = join(REPO, "config", "houses.ts");

const temporaryFolders: string[] = [];
afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-house-add-"));
  temporaryFolders.push(folder);
  return folder;
}

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function addHouse(listCopy: string, answers: string[]) {
  return spawnSync(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
      "--import",
      "./scripts/hub/find-typescript.ts",
      "scripts/house-add/add.ts",
      listCopy,
    ],
    { cwd: REPO, input: answers.map((answer) => `${answer}\n`).join(""), encoding: "utf8" },
  );
}

describe("npm run house:add", () => {
  it("adds the house by changing only the list's first empty lot, and touches neither the real list nor the project", () => {
    const work = temporaryFolder();
    const project = join(work, "invented-shop");
    mkdirSync(project);
    writeFileSync(join(project, "invented.txt"), "invented\n");
    const projectBefore = { files: readdirSync(project), changedAt: statSync(project).mtimeMs };
    const listCopy = join(work, "houses.ts");
    writeFileSync(listCopy, readFileSync(REAL_LIST));
    const realBefore = sha256(REAL_LIST);
    const before = readFileSync(listCopy, "utf8");

    const ran = addHouse(listCopy, [project, "Invented Shop", "pink star", "/srv/invented-a, /srv/invented-b"]);

    expect(ran.status, ran.stderr).toBe(0);
    const after = readFileSync(listCopy, "utf8");
    const emptyLot = '  { forSale: true, lot: "right of the lower street" },\n';
    const [head, tail] = before.split(emptyLot);
    expect(after.startsWith(head) && after.endsWith(tail)).toBe(true);
    const entry = after.slice(head.length, after.length - tail.length);
    expect(entry).toBe(
      [
        "  {",
        '    project: "Invented Shop",',
        '    lot: "right of the lower street",',
        '    build: "plaster cottage",',
        '    sign: "pink star",',
        "    props: [],",
        '    data: "real",',
        `    folders: [${JSON.stringify(project)}, "/srv/invented-a", "/srv/invented-b"],`,
        "  },",
        "",
      ].join("\n"),
    );
    expect(sha256(REAL_LIST)).toBe(realBefore);
    expect({ files: readdirSync(project), changedAt: statSync(project).mtimeMs }).toEqual(projectBefore);
  });

  it("asks again for a folder that isn't there and a sign style it doesn't know, and names the house after its folder by default", () => {
    const work = temporaryFolder();
    const project = join(work, "invented-studio");
    mkdirSync(project);
    const listCopy = join(work, "houses.ts");
    writeFileSync(listCopy, readFileSync(REAL_LIST));

    const ran = addHouse(listCopy, [join(work, "not-there"), project, "", "9", "2", ""]);

    expect(ran.status, ran.stderr).toBe(0);
    expect(ran.stdout).toContain("That folder isn't there.");
    expect(ran.stdout).toContain("Pick one of the sign styles above.");
    const after = readFileSync(listCopy, "utf8");
    expect(after).toContain('    project: "invented-studio",\n');
    expect(after).toContain('    sign: "blue arrow",\n');
  });

  it("writes nothing when the answers run out", () => {
    const work = temporaryFolder();
    const listCopy = join(work, "houses.ts");
    writeFileSync(listCopy, readFileSync(REAL_LIST));
    const before = sha256(listCopy);

    const ran = addHouse(listCopy, [work]);

    expect(ran.status).toBe(1);
    expect(sha256(listCopy)).toBe(before);
  });
});

describe("the list entry", () => {
  const list = readFileSync(REAL_LIST, "utf8");
  const house = { folder: "/srv/invented", project: "", sign: "pink star", extraFolders: [] } as const;

  it("refuses a name that is already a house's, and a list with no empty lot", () => {
    expect(() => withHouseAdded(list, { ...house, project: "approval-desk" }, ["approval-desk"])).toThrow(HouseListError);
    const full = list.replace(/^ *\{ forSale: true, lot: "[^"]*" \},\n/gm, "");
    expect(() => withHouseAdded(full, house, [])).toThrow("Every lot has a house on it");
  });

  it("writes folders under the home folder with ~, so no user name lands in the list", () => {
    expect(listedFolder("/home/example/Projects/shop", "/home/example")).toBe("~/Projects/shop");
    expect(listedFolder("~/Projects/shop", "/home/example")).toBe("~/Projects/shop");
    expect(listedFolder("/home/example", "/home/example")).toBe("~");
    expect(listedFolder("/home/someone/shop", "/home/example")).toBe("/home/someone/shop");
  });

  it("knows a sign style by its number or its name", () => {
    expect(signStyleOf("1")).toBe("green tick marquee");
    expect(signStyleOf(" pink star ")).toBe("pink star");
    expect(signStyleOf("0")).toBeNull();
    expect(signStyleOf("purple")).toBeNull();
  });
});
