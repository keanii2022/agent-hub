// Break team A: the hub's records, the pinned .live copies, the log roll and
// the crew npm scripts. Each `it.fails` is a real bug that flips to a failure
// (and should become a plain `it`) once it's fixed. Everything runs in temp
// folders with a temp HOME; nothing touches data/, ~/ or the live hub.
// See docs/break-log/team-a.md for the plain-words write-up.
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { currentLiveOf, logRollScriptOf, pinLiveCopy, type CommandRun } from "../../../scripts/hub/hub-agent";
import { openHubStore } from "../../../lib/store";
import { HUB_SCHEMA_VERSION } from "../../../lib/store/database";

const run = promisify(execFile);
const REPO = join(import.meta.dirname, "..", "..", "..");
const NODE_FLAGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts"];

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
function temp(): string {
  const folder = mkdtempSync(join(tmpdir(), "break-a-records-"));
  folders.push(folder);
  return folder;
}

describe("A16 a record written by a newer hub", () => {
  it.fails("an older hub copy refuses a record whose schema is newer than it knows", () => {
    const path = join(temp(), "hub.sqlite");
    openHubStore(path).close();
    const raw = new DatabaseSync(path);
    raw.exec(`PRAGMA user_version = ${HUB_SCHEMA_VERSION + 1}`);
    raw.close();
    // e.g. the pinned .live copy (old commit) opening data/ after the working copy migrated it.
    expect(() => openHubStore(path)).toThrow();
  });
});

describe("A17 the hub log only rolls when the hub starts", () => {
  it.fails("a hub that keeps running doesn't grow its log past the cap", () => {
    const folder = temp();
    const log = join(folder, "phone-hub.log");
    const cap = 1000;
    // Stands in for a long-lived hub writing 5x the cap without restarting.
    const ran = spawnSync("/bin/sh", ["-c", logRollScriptOf(log, cap, 3), "phone-hub", "/bin/sh", "-c", "head -c 5000 /dev/zero | tr '\\0' a"]);
    expect(ran.status).toBe(0);
    expect(statSync(log).size).toBeLessThanOrEqual(cap);
  });
});

describe("A18 pruning old pinned copies after a switch back", () => {
  it.fails("pinning a new commit keeps the copy the running hub was switched back to", () => {
    const repo = temp();
    const live = join(repo, ".live");
    const sha = (letter: string) => letter.repeat(40);
    const dayAgo = (days: number) => Date.now() / 1000 - days * 86400;
    // Three copies; the oldest one (c) is current because Keani rolled back to it.
    for (const [letter, days] of [["c", 3], ["d", 1], ["e", 2]] as const) {
      mkdirSync(join(live, sha(letter)), { recursive: true });
      utimesSync(join(live, sha(letter)), dayAgo(days), dayAgo(days));
    }
    symlinkSync(sha("c"), currentLiveOf(live));
    const fakeGit: CommandRun = (program, args) => (program === "git" && args.includes("rev-parse") ? { ok: true, output: sha("a") } : { ok: true, output: "" });
    pinLiveCopy(repo, "HEAD", live, fakeGit);
    // The hub launchd still runs from c until bootout; c is also the copy to roll back to.
    expect(existsSync(join(live, sha("c")))).toBe(true);
  });
});

/** Runs a crew script the way `npm run crew:…` does, with a temp HOME and a temp crew file. */
async function crewScript(script: string, args: string[]): Promise<{ code: number; out: string }> {
  const home = temp();
  try {
    const { stdout, stderr } = await run("node", [...NODE_FLAGS, script, ...args], { cwd: REPO, env: { ...process.env, HOME: home, HUB_CREW_FILE: join(home, "crew.json") } });
    return { code: 0, out: `${stdout}${stderr}` };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, out: `${failed.stdout}${failed.stderr}` };
  }
}

describe("A19 a --school with no folder after it", () => {
  it.fails("crew:compare says what's missing instead of a node stack trace", async () => {
    const { out } = await crewScript("scripts/crew/then-vs-now.ts", ["hexx", "--school"]);
    expect(out).not.toMatch(/node:path|validateString|at .+\(node:/);
    expect(out).toMatch(/--school/);
  });
});

describe("A20 crew:office on an empty or mistyped school folder", () => {
  it.fails("records says nothing was found instead of printing nothing at all", async () => {
    const missing = join(temp(), "crew-scool");
    const { out } = await crewScript("scripts/crew/office.ts", ["records", "--school", missing]);
    expect(out.trim()).not.toBe("");
  });
});

describe("store holds up (no bug found, kept as a guard)", () => {
  it("opening the same record twice doesn't rerun or break the migration", () => {
    const path = join(temp(), "hub.sqlite");
    openHubStore(path).close();
    const again = openHubStore(path);
    expect(again.readLines()).toEqual([]);
    again.close();
  });

  it("a file that isn't a database is refused in plain words", () => {
    const path = join(temp(), "hub.sqlite");
    writeFileSync(path, "garbage, not sqlite");
    expect(() => openHubStore(path)).toThrow(/couldn't open its record/);
  });
});
