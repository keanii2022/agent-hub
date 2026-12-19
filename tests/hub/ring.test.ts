import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToRing, readRing, removeFromRing, ringCandidatesOf, ringProjectsOf, RING_FILE, STARTING_RING } from "../../lib/hub/ring";

let home: string;
let projects: string;
let data: string;
let phone: string;

function project(name: string): string {
  const folder = join(projects, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "PLAN.md"), "a project\n");
  return folder;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ring-"));
  projects = join(home, "Projects");
  data = join(home, "data");
  phone = join(home, "phone");
  mkdirSync(projects);
  mkdirSync(phone);
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("the project ring", () => {
  it("starts from the real work: boxcutter, money crew, content-pipeline", () => {
    expect(readRing(data)).toEqual([...STARTING_RING]);
  });

  it("offers project folders, never workflow or frozen ones, nor ones already on it", () => {
    for (const name of ["boxcutter", "demo-day", "agent-hub", "big-bro-pager", "life-plan", "data-operations"]) project(name);
    expect(ringCandidatesOf(data, [projects])).toEqual(["demo-day"]);
  });

  it("adds an offered project and remembers it", () => {
    project("demo-day");
    expect(addToRing(data, "demo-day", [projects])).toEqual({ changed: true, ring: [...STARTING_RING, "demo-day"] });
    expect(readRing(data)).toEqual([...STARTING_RING, "demo-day"]);
  });

  it("won't add a workflow project, a missing folder, or a repeat", () => {
    project("big-bro-pager");
    project("boxcutter");
    for (const name of ["big-bro-pager", "nowhere", "boxcutter"]) expect(addToRing(data, name, [projects]).changed).toBe(false);
    expect(existsSync(join(data, RING_FILE))).toBe(false);
  });

  it("removes a project from the list without touching its folder", () => {
    const folder = project("boxcutter");
    expect(removeFromRing(data, "boxcutter")).toEqual({ changed: true, ring: ["money-crew", "content-pipeline"] });
    expect(readFileSync(join(folder, "PLAN.md"), "utf8")).toBe("a project\n");
    expect(removeFromRing(data, "boxcutter").changed).toBe(false);
  });

  it("can be emptied and stays empty", () => {
    for (const name of STARTING_RING) removeFromRing(data, name);
    expect(readRing(data)).toEqual([]);
  });

  it("gives a glass stand-in (no object) until the project's model exists", () => {
    mkdirSync(join(phone, "objects"));
    writeFileSync(join(phone, "objects", "boxcutter.glb"), "glb");
    expect(ringProjectsOf(data, phone)).toEqual([
      { project: "boxcutter", object: "/phone/objects/boxcutter.glb" },
      { project: "money-crew", object: null },
      { project: "content-pipeline", object: null },
    ]);
  });

  it("falls back to the starting ring when the file is broken", () => {
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, RING_FILE), "{not json");
    expect(readRing(data)).toEqual([...STARTING_RING]);
  });
});
