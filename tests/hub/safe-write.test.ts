import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readJsonKeepingBad, updateFileLocked, writeFileAtomic } from "../../scripts/crew/safe-write.mjs";

const HELPER = join(import.meta.dirname, "..", "..", "scripts", "crew", "safe-write.mjs");
const HOOK = join(import.meta.dirname, "..", "..", "scripts", "hub", "crew-hook.mjs");
const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) {
    chmodSync(folder, 0o755);
    rmSync(folder, { recursive: true, force: true });
  }
});

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-safe-write-"));
  temporaryFolders.push(root);
  return root;
}

/** A separate node process appending `count` lines tagged `who`, each one a locked read-modify-write. */
function appender(file: string, who: string, count: number): Promise<number | null> {
  const script = `import { updateFileLocked } from ${JSON.stringify(HELPER)};
for (let at = 0; at < ${count}; at++) updateFileLocked(${JSON.stringify(file)}, (text) => (text ?? "") + "${who}" + at + "\\n");`;
  return new Promise((done) => spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "ignore" }).on("exit", done));
}

describe("safe writes", () => {
  it("lands every change from two writers racing on one file", async () => {
    const file = join(folder(), "rules.md");
    expect(await Promise.all([appender(file, "a", 60), appender(file, "b", 60)])).toEqual([0, 0]);
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(120);
    for (const who of ["a", "b"]) expect(lines.filter((line) => line.startsWith(who)).map((line) => Number(line.slice(1)))).toEqual([...Array(60).keys()]);
    expect(readdirSync(join(file, ".."))).toEqual(["rules.md"]);
  });

  it("leaves the old file whole when a write fails", () => {
    const shelf = folder();
    const file = join(shelf, "candidates.md");
    writeFileSync(file, "- old rule\n");
    chmodSync(shelf, 0o555);
    expect(() => writeFileAtomic(file, "- new rule\n")).toThrow();
    expect(() => updateFileLocked(file, () => "- new rule\n")).toThrow();
    chmodSync(shelf, 0o755);
    expect(readFileSync(file, "utf8")).toBe("- old rule\n");
    expect(readdirSync(shelf)).toEqual(["candidates.md"]);
  });

  it("keeps a corrupt JSON file as .bad instead of reading it as empty", () => {
    const file = join(folder(), "goals.json");
    writeFileSync(file, "{ half a fi");
    expect(readJsonKeepingBad(file)).toBeUndefined();
    expect(existsSync(file)).toBe(false);
    const [aside] = readdirSync(join(file, "..")).filter((name) => name.startsWith("goals.json.bad-"));
    expect(readFileSync(join(file, "..", aside), "utf8")).toBe("{ half a fi");
  });

  it("sets a corrupt crew.json aside before the hook starts fresh", () => {
    const root = folder();
    const agents = join(root, "home", ".claude", "agents");
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, "hexx.md"), "# hexx\n");
    const data = join(root, "data");
    mkdirSync(data);
    const crewFile = join(data, "crew.json");
    const history = '{"open":{},"agents":{"hexx":{"history":[{"id":"old"}]}}, oops';
    writeFileSync(crewFile, history);
    const start = JSON.stringify({ agent_id: "a1", agent_type: "hexx", cwd: root, session_id: "s1", transcript_path: join(root, "s.jsonl") });
    const run = spawnSync(process.execPath, [HOOK, "start"], { input: start, env: { ...process.env, HOME: join(root, "home"), HUB_CREW_FILE: crewFile }, encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stderr).toMatch(/kept it as crew\.json\.bad-/);
    const [aside] = readdirSync(data).filter((name) => name.startsWith("crew.json.bad-"));
    expect(readFileSync(join(data, aside), "utf8")).toBe(history);
    expect(JSON.parse(readFileSync(crewFile, "utf8")).open.a1).toMatchObject({ id: "a1", who: "hexx" });
  });
});
