import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APPROVED_PITCHES, objectFileOf, readObjectJobs } from "../../lib/hub/object-build";

const run = promisify(execFile);
const REPO = join(import.meta.dirname, "..", "..");
const SCRIPT = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/object.ts"];

let folder: string;
let data: string;

/** A pretend Blender: writes "glb for <name>" to the out file it's handed and logs its arguments; no real Blender runs. */
function fakeBlender(behaviour: "works" | "breaks"): string {
  const program = join(folder, "blender");
  // The name and out file are its last two arguments.
  const body =
    behaviour === "works"
      ? 'for arg; do name="$out"; out="$arg"; done\necho "$@" >> "$BLENDER_LOG"\nprintf "glb for %s" "$name" > "$out"\n'
      : 'echo "model-object: something snapped" >&2\nexit 1\n';
  writeFileSync(program, `#!/bin/sh\n${body}`);
  chmodSync(program, 0o755);
  return program;
}

async function hubObject(args: string[], blender: string): Promise<string> {
  const env = { ...process.env, HUB_DATABASE_PATH: join(data, "hub.db"), BLENDER: blender, BLENDER_LOG: join(folder, "blender.log") };
  const { stdout } = await run(process.execPath, [...SCRIPT, ...args], { cwd: REPO, env });
  return stdout;
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "object-model-"));
  data = join(folder, "data");
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("hub:object -- model", () => {
  it("models one object in Blender, drops the GLB in place and marks its job ready", async () => {
    await hubObject(["model", "money-crew"], fakeBlender("works"));
    expect(readFileSync(objectFileOf(data, "money-crew"), "utf8")).toBe("glb for money-crew");
    expect(readObjectJobs(data)["money-crew"]).toMatchObject({ pitch: APPROVED_PITCHES["money-crew"], status: "ready" });
    expect(readFileSync(join(folder, "blender.log"), "utf8")).toContain("scripts/blender/model-object.py -- money-crew");
    expect(readdirSync(join(data, "objects"))).toEqual(["money-crew.glb"]);
  });

  it("creates the hall's job with a pitch when it has none yet", async () => {
    await hubObject(["model", "hall"], fakeBlender("works"));
    const hall = readObjectJobs(data).hall;
    expect(hall?.status).toBe("ready");
    expect(hall?.pitch).toBe(APPROVED_PITCHES.hall ?? "a round meeting table");
  });

  it("models the classroom next to the hall, with its own pitch", async () => {
    await hubObject(["model", "classroom"], fakeBlender("works"));
    expect(readFileSync(objectFileOf(data, "classroom"), "utf8")).toBe("glb for classroom");
    expect(readFileSync(join(folder, "blender.log"), "utf8")).toContain("scripts/blender/model-object.py -- classroom");
    expect(readObjectJobs(data).classroom).toMatchObject({ pitch: "a one-room schoolhouse with a bell cupola and a chalk board by the door", status: "ready" });
  });

  it("models every one it knows with --all", async () => {
    await hubObject(["model", "--all"], fakeBlender("works"));
    const jobs = readObjectJobs(data);
    for (const name of ["hall", "classroom", "boxcutter", "money-crew", "content-pipeline"]) {
      expect(existsSync(objectFileOf(data, name))).toBe(true);
      expect(jobs[name]?.status).toBe("ready");
    }
  });

  it("refuses a name it can't model and touches nothing", async () => {
    for (const name of ["demo-day", "../evil", "toString", ""]) {
      expect(await hubObject(["model", name], fakeBlender("works"))).toContain("isn't one Blender can model");
    }
    expect(existsSync(join(folder, "blender.log"))).toBe(false);
    expect(existsSync(data)).toBe(false);
  });

  it("leaves no half file and no ready job when Blender fails", async () => {
    await expect(hubObject(["model", "boxcutter"], fakeBlender("breaks"))).rejects.toThrow(/something snapped/);
    expect(readdirSync(join(data, "objects"))).toEqual([]);
    expect(readObjectJobs(data).boxcutter?.status).not.toBe("ready");
  });
});
