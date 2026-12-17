import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// The crew hook, run the way Claude Code runs it: `node crew-hook.mjs start|stop`
// with the hook's JSON on stdin. HOME is a temp folder, so ~/.claude/agents is
// an invented crew and the real one is never read.

const HOOK = join(import.meta.dirname, "..", "..", "scripts", "hub", "crew-hook.mjs");

const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Place = { home: string; crewFile: string; session: string; work: string };

/** A home with hexx and mello on the crew, a session transcript path and a folder to work in. */
function place(): Place {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-crew-hook-"));
  temporaryFolders.push(root);
  const agents = join(root, "home", ".claude", "agents");
  mkdirSync(agents, { recursive: true });
  for (const who of ["hexx", "mello"]) writeFileSync(join(agents, `${who}.md`), `# ${who}\n`);
  const work = join(root, "bakery");
  mkdirSync(work);
  return { home: join(root, "home"), crewFile: join(root, "data", "crew.json"), session: join(root, "session.jsonl"), work };
}

const environment = (at: Place) => ({ ...process.env, HOME: at.home, HUB_CREW_FILE: at.crewFile });

function hook(at: Place, command: string, stdin: string) {
  return spawnSync(process.execPath, [HOOK, command], { input: stdin, env: environment(at), encoding: "utf8" });
}

function hookAsync(at: Place, command: string, stdin: string): Promise<number | null> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [HOOK, command], { env: environment(at), stdio: ["pipe", "ignore", "ignore"] });
    child.on("exit", done);
    child.stdin.end(stdin);
  });
}

const startOf = (at: Place, id: string, who = "hexx", cwd = at.work) =>
  JSON.stringify({ agent_id: id, agent_type: who, cwd, session_id: "s1", transcript_path: at.session });

const agentBase = (at: Place, id: string) => join(at.session.replace(/\.jsonl$/, ""), "subagents", `agent-${id}`);

/** The agent's own meta.json and transcript, as Claude Code leaves them next to the session. */
function agentFiles(at: Place, id: string, turns: object[], meta: object = {}) {
  const base = agentBase(at, id);
  mkdirSync(join(base, ".."), { recursive: true });
  writeFileSync(`${base}.meta.json`, JSON.stringify({ agentType: "hexx", description: "Bake the bread", ...meta }));
  writeFileSync(`${base}.jsonl`, turns.map((turn) => JSON.stringify(turn)).join("\n") + "\n");
  return `${base}.jsonl`;
}

const crewOf = (at: Place) => JSON.parse(readFileSync(at.crewFile, "utf8"));

describe("the crew hook", () => {
  it("writes a working run on start, and a done run in the history on stop", () => {
    const at = place();
    expect(hook(at, "start", startOf(at, "a1")).status).toBe(0);
    const started = crewOf(at);
    expect(started.open.a1).toMatchObject({ id: "a1", who: "hexx", project: "bakery", cwd: at.work, status: "working" });
    expect(started.agents).toEqual({});
    expect(Number.isSafeInteger(started.updated)).toBe(true);

    const transcript = agentFiles(at, "a1", [
      { type: "user", message: { content: "Bake the bread" } },
      { type: "assistant", message: { content: [{ type: "text", text: "Baked." }] } },
      { type: "attachment" },
    ]);
    const stop = JSON.stringify({ agent_id: "a1", agent_type: "hexx", agent_transcript_path: transcript });
    expect(hook(at, "stop", stop).status).toBe(0);

    const stopped = crewOf(at);
    expect(stopped.open).toEqual({});
    expect(stopped.agents.hexx.history).toHaveLength(1);
    expect(stopped.agents.hexx.history[0]).toMatchObject({ id: "a1", status: "done", reason: null, task: "Bake the bread" });
    expect(stopped.agents.hexx.history[0].ended).toBeGreaterThanOrEqual(started.open.a1.started);
  });

  it("files every closed run, and seeds receipts with the runs old USED lines already name", () => {
    const at = place();
    const shelf = join(at.crewFile, "..", "crew-school", "sora");
    mkdirSync(shelf, { recursive: true });
    writeFileSync(join(shelf, "used.jsonl"), `${JSON.stringify({ at: "2026-12-01T10:00:00.000Z", lesson: "x", run: "trimmed-long-ago" })}\n{"cut off`);
    hook(at, "start", startOf(at, "a1"));
    expect(crewOf(at).filed).toEqual({ "trimmed-long-ago": "sora" });
    hook(at, "stop", JSON.stringify({ agent_id: "a1", agent_type: "hexx", agent_transcript_path: agentFiles(at, "a1", []) }));
    expect(crewOf(at).filed).toEqual({ "trimmed-long-ago": "sora", a1: "hexx" });
  });

  it("marks a run failed with an API error as its last word", () => {
    const at = place();
    hook(at, "start", startOf(at, "a1"));
    const transcript = agentFiles(at, "a1", [{ type: "assistant", isApiErrorMessage: true, message: { content: "overloaded" } }]);
    hook(at, "stop", JSON.stringify({ agent_id: "a1", agent_type: "hexx", agent_transcript_path: transcript }));
    expect(crewOf(at).agents.hexx.history[0]).toMatchObject({ status: "failed", reason: "api error" });
  });

  it("closes a stopped agent as failed \"stopped\" on the next sweep, since it sends no stop", () => {
    const at = place();
    hook(at, "start", startOf(at, "a1"));
    agentFiles(at, "a1", [{ type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }]);
    hook(at, "start", startOf(at, "m1", "mello"));

    const crew = crewOf(at);
    expect(Object.keys(crew.open)).toEqual(["m1"]);
    expect(crew.agents.hexx.history[0]).toMatchObject({ id: "a1", status: "failed", reason: "stopped", task: "Bake the bread" });
  });

  it("names the project after the repo, not the worktree", () => {
    const at = place();
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: at.work, stdio: "ignore", env: environment(at) });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "first");
    const worktree = join(at.work, "..", "side-tree");
    git("worktree", "add", "-q", worktree);
    hook(at, "start", startOf(at, "a1", "hexx", worktree));
    expect(crewOf(at).open.a1).toMatchObject({ project: "bakery", cwd: worktree });
  });

  it("loses no run when several start at once", async () => {
    const at = place();
    const ids = ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"];
    const codes = await Promise.all(ids.map((id) => hookAsync(at, "start", startOf(at, id))));
    expect(codes.every((code) => code === 0)).toBe(true);
    expect(Object.keys(crewOf(at).open).sort()).toEqual(ids);
    expect(existsSync(`${at.crewFile}.lock`)).toBe(false);
  });

  it("ignores agent types that aren't on the crew", () => {
    const at = place();
    for (const who of ["Explore", "general-purpose", "", "../hexx"]) {
      expect(hook(at, "start", startOf(at, "x1", who)).status).toBe(0);
    }
    expect(existsSync(at.crewFile)).toBe(false);
  });

  it("exits 0 quietly without writing on garbage, an unknown command or an empty setting", () => {
    const at = place();
    for (const [command, stdin] of [
      ["start", "not json {"],
      ["start", "[1, 2"],
      ["start", "null"],
      ["sideways", startOf(at, "a1")],
      ["stop", ""],
    ]) {
      const ran = hook(at, command, stdin);
      expect(ran.status).toBe(0);
      expect(ran.stdout + ran.stderr).toBe("");
    }
    const off = spawnSync(process.execPath, [HOOK, "start"], {
      input: startOf(at, "a1"),
      env: { ...environment(at), HUB_CREW_FILE: "" },
    });
    expect(off.status).toBe(0);
    expect(existsSync(at.crewFile)).toBe(false);
  });
});
