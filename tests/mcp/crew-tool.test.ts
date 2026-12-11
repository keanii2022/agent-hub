import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crewTool } from "../../mcp/crew-tool";
import type { HubTools } from "../../mcp/tools";

// The `crew` tool on invented crew files in a temp folder.

const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function folder(): string {
  const made = mkdtempSync(join(tmpdir(), "agent-hub-crew-tool-"));
  temporaryFolders.push(made);
  return made;
}

const now = () => Math.floor(Date.now() / 1000);

/** A transcript last written `minutesAgo` minutes ago. */
function transcript(where: string, name: string, minutesAgo: number): string {
  const path = join(where, `${name}.jsonl`);
  writeFileSync(path, `${JSON.stringify({ type: "assistant", message: { content: "on it" } })}\n`);
  const when = (Date.now() - minutesAgo * 60_000) / 1000;
  utimesSync(path, when, when);
  return path;
}

function crewCall(crewFile: string | null) {
  const hub = { crewFile: () => crewFile } as HubTools;
  return crewTool.call(hub, {});
}

describe("the crew tool", () => {
  it("shows a busy agent as working, a quiet one as stuck, and the others' last job", () => {
    const where = folder();
    const crewFile = join(where, "crew.json");
    const open = {
      a1: { id: "a1", who: "hexx", task: "Bake the bread", project: "bakery", cwd: where, started: now() - 120, status: "working", meta: join(where, "none.meta.json"), transcript: transcript(where, "a1", 1) },
      j1: { id: "j1", who: "jig", task: "", project: "garden", cwd: where, started: now() - 3600, status: "working", meta: join(where, "none.meta.json"), transcript: transcript(where, "j1", 20) },
    };
    const mello = { id: "m1", who: "mello", task: "Review the oven", project: "bakery", cwd: where, started: now() - 7200, ended: now() - 3700, status: "failed", reason: "stopped" };
    writeFileSync(crewFile, JSON.stringify({ open, agents: { mello: { history: [mello] } }, updated: now() }));

    expect(crewCall(crewFile)).toEqual({
      text: [
        "hexx: working on bakery (Bake the bread) · started 2m ago",
        "jig: stuck on garden · started 1h ago",
        "mello: failed (stopped) w/ Review the oven on bakery · 1h ago",
      ].join("\n"),
      refused: false,
    });
  });

  it("sweeps first: a run silent for hours with no transcript is closed as lost", () => {
    const where = folder();
    const crewFile = join(where, "crew.json");
    const gone = { id: "a1", who: "hexx", task: "Bake", project: "bakery", cwd: where, started: now() - 4 * 3600, status: "working", meta: join(where, "none.meta.json"), transcript: join(where, "none.jsonl") };
    writeFileSync(crewFile, JSON.stringify({ open: { a1: gone }, agents: {} }));

    expect(crewCall(crewFile).text).toBe("hexx: failed (lost) w/ Bake on bakery · 0m ago");
    expect(JSON.parse(readFileSync(crewFile, "utf8")).open).toEqual({});
  });

  it("says nobody has run yet when there is no crew file, and that it's off when set empty", () => {
    expect(crewCall(join(folder(), "crew.json"))).toEqual({
      text: "Nobody's run yet. The crew shows up here once an agent starts.",
      refused: false,
    });
    expect(crewCall(null).refused).toBe(true);
  });
});
