import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  APPROVAL_DESK_FOLDER_VARIABLE,
  approvalDeskFolder,
  approvalDeskRealDoor,
  runCommand,
  type CommandCall,
  type CommandRunner,
} from "../../lib/decisions/approval-desk-door";
import { decideAtTheDesk, type DecisionDesk } from "../../lib/decisions/decide";
import { deskDoors } from "../../lib/decisions/desk-doors";
import { STAND_IN_DOORS, type DecisionDoor } from "../../lib/decisions/doors";
import { readDeskDecisions } from "../../lib/decisions/read";
import { IN_MEMORY_DATABASE, openHubStore, type HubStore } from "../../lib/store";

// approval-desk's real door is a command approval-desk runs (Q6). These tests hand
// it a stand-in runner, so nothing outside the hub is run, except where a test says so.

const choices = [
  { id: "approve", label: "Approve" },
  { id: "reject", label: "Reject" },
];

function asking(id: string, request: string, demo: boolean) {
  return {
    project: "approval-desk",
    agent: "refund-agent",
    request,
    step: "gate_decision",
    what: "The gate sent a $150.00 refund to a person",
    status: "needs_human",
    when: "2026-10-05T14:03:00Z",
    id,
    choices,
    demo,
  };
}

const realAsk = asking("7", "REQ-002", false);
const demoAsk = { ...asking("41", "REQ-1", true), details: { amount: 95 } };
const now = new Date("2026-10-05T14:10:00Z");
const stores: HubStore[] = [];
const temps: string[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-hub-door-"));
  temps.push(dir);
  return dir;
}

/** A runner that records each call and answers with what it is given. */
function scriptedRunner(answer: { stdout: string } | "failed") {
  const calls: CommandCall[] = [];
  const run: CommandRunner = (call) => {
    calls.push(call);
    return answer;
  };
  return { run, calls };
}

const printed = (answer: unknown) => ({ stdout: `${JSON.stringify(answer)}\n` });

function hub(door: DecisionDoor, { real = true, lines = [realAsk] }: { real?: boolean; lines?: unknown[] } = {}) {
  const store = openHubStore(IN_MEMORY_DATABASE);
  stores.push(store);
  store.addLines(lines);
  const desk: DecisionDesk = { store, doors: [door, ...STAND_IN_DOORS], realProjects: real ? ["approval-desk"] : [], now };
  return { store, desk };
}

describe("the APPROVAL_DESK_FOLDER setting", () => {
  it("unset or blank keeps the stand-in door; set puts the real door first", () => {
    expect(APPROVAL_DESK_FOLDER_VARIABLE).toBe("APPROVAL_DESK_FOLDER");
    expect(approvalDeskFolder({})).toBeNull();
    expect(approvalDeskFolder({ APPROVAL_DESK_FOLDER: "  " })).toBeNull();
    expect(deskDoors({})).toBe(STAND_IN_DOORS);

    const doors = deskDoors({ APPROVAL_DESK_FOLDER: "/somewhere/approval-desk" });
    expect(doors).toHaveLength(STAND_IN_DOORS.length + 1);
    expect(doors[0]).toMatchObject({ project: "approval-desk", takesRealLines: true });
  });
});

describe("approval-desk's real door", () => {
  it("H3: an approve runs approval-desk's own command in its folder, on the database the hub reads", async () => {
    const { run, calls } = scriptedRunner(printed({ accepted: true, reason: "Approved and paid $150.00 (refund RF016)." }));
    const door = approvalDeskRealDoor({ folder: "/x/approval-desk", databasePath: "data/approval-desk.db", run, timeoutMs: 1234 });
    const { store, desk } = hub(door);

    const outcome = await decideAtTheDesk(desk, { project: "approval-desk", lineId: "7", choice: "approve" });

    expect(outcome).toMatchObject({ outcome: "accepted", answer: { projectSaid: "accepted" } });
    expect(calls).toEqual([
      {
        folder: "/x/approval-desk",
        args: ["hub:decide", "--", '{"requestId":"REQ-002","choice":"approve"}'],
        environment: { APPROVAL_DESK_DB: resolve("data/approval-desk.db") },
        timeoutMs: 1234,
      },
    ]);
    // approval-desk writes its own logbook line; the hub adds none of its own for it.
    expect(store.readLines({ project: "approval-desk" })).toHaveLength(1);
  });

  it("H7: a reject carries its note to the command", async () => {
    const { run, calls } = scriptedRunner(printed({ accepted: true, reason: "Rejected. Nothing was paid." }));
    const { desk } = hub(approvalDeskRealDoor({ folder: "/x", databasePath: null, run }));

    await decideAtTheDesk(desk, { project: "approval-desk", lineId: "7", choice: "reject", note: "Too late." });

    expect(calls[0].args[2]).toBe('{"requestId":"REQ-002","choice":"reject","note":"Too late."}');
    expect(calls[0].environment).toEqual({});
  });

  it("H2: a no from approval-desk shows as the desk's plain no, with its reason", async () => {
    const { run } = scriptedRunner(printed({ accepted: false, reason: "Request REQ-002 was already decided" }));
    const { store, desk } = hub(approvalDeskRealDoor({ folder: "/x", databasePath: null, run }));

    const outcome = await decideAtTheDesk(desk, { project: "approval-desk", lineId: "7", choice: "approve" });

    expect(outcome).toMatchObject({
      outcome: "refused_by_project",
      answer: { projectSaid: "refused", reason: "Request REQ-002 was already decided" },
    });
    expect(outcome.words).toContain("approval-desk said no: Request REQ-002 was already decided");
    expect(store.findDecision("approval-desk", "7")?.doorAnswer?.answer).toBe("refused");
  });

  it.each([
    { why: "the command failed, was missing or timed out", answer: "failed" as const },
    { why: "it printed nothing", answer: { stdout: "" } },
    { why: "it printed something that isn't its answer", answer: { stdout: "npm WARN something\n" } },
    { why: "its answer has no reason", answer: printed({ accepted: true, reason: " " }) },
  ])("door down when $why: the decision is on record but not marked as sent, and never sent twice (H6)", async ({ answer }) => {
    const { run, calls } = scriptedRunner(answer);
    const { store, desk } = hub(approvalDeskRealDoor({ folder: "/x", databasePath: null, run }));

    const outcome = await decideAtTheDesk(desk, { project: "approval-desk", lineId: "7", choice: "approve" });

    expect(outcome).toMatchObject({ outcome: "door_down", answer: { choice: "approve", projectSaid: null } });
    expect(outcome.words).toBe(
      "approval-desk's door didn't answer, so your answer was not sent. It stays on record here; decide this one in approval-desk itself.",
    );
    expect(store.findDecision("approval-desk", "7")?.doorAnswer).toBeNull();

    const again = await decideAtTheDesk(desk, { project: "approval-desk", lineId: "7", choice: "approve" });
    expect(again.outcome).toBe("already_decided");
    expect(calls).toHaveLength(1);
  });

  it("H3: the real door takes real lines only, and a stand-in never answers a real line", async () => {
    const { run, calls } = scriptedRunner(printed({ accepted: true, reason: "ok" }));
    const door = approvalDeskRealDoor({ folder: "/x", databasePath: null, run });

    // approval-desk on its scripted day: its scripted line goes to the stand-in, never to the command.
    const scripted = hub(door, { real: false, lines: [demoAsk] });
    expect((await decideAtTheDesk(scripted.desk, { project: "approval-desk", lineId: "41", choice: "approve" })).outcome).toBe("accepted");
    expect(calls).toHaveLength(0);

    // approval-desk on its own data, with no real door: no buttons work.
    const noRealDoor = hub(door, { lines: [realAsk] });
    noRealDoor.desk.doors = STAND_IN_DOORS;
    expect((await decideAtTheDesk(noRealDoor.desk, { project: "approval-desk", lineId: "7", choice: "approve" })).outcome).toBe("no_door");
  });

  it("the desk is told approval-desk can take answers only while its real lines have a real door", () => {
    const door = approvalDeskRealDoor({ folder: "/x", databasePath: null, run: scriptedRunner("failed").run });
    const reading = (doors: readonly DecisionDoor[], realProjects: string[]) => {
      const store = openHubStore(IN_MEMORY_DATABASE);
      stores.push(store);
      const { canAnswer, canAnswerReal } = readDeskDecisions({ store, doors, realProjects, now });
      return { canAnswer, canAnswerReal };
    };

    expect(reading([door, ...STAND_IN_DOORS], ["approval-desk"])).toMatchObject({ canAnswerReal: ["approval-desk"] });
    expect(reading([door, ...STAND_IN_DOORS], ["approval-desk"]).canAnswer).not.toContain("approval-desk");
    expect(reading(STAND_IN_DOORS, ["approval-desk"]).canAnswerReal).toEqual([]);
    // On its scripted day its stand-in answers, and the real door waits for real lines.
    expect(reading([door, ...STAND_IN_DOORS], [])).toMatchObject({ canAnswerReal: [] });
    expect(reading([door, ...STAND_IN_DOORS], []).canAnswer).toContain("approval-desk");
  });
});

describe("running the command for real (free: a tiny stand-in package, no approval-desk)", () => {
  function folderWith(script: string): string {
    const dir = tempDir();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "door", private: true, scripts: { "hub:decide": script } }));
    return dir;
  }

  it("hands back exactly what the command printed", () => {
    const folder = folderWith(`node -e "console.log(JSON.stringify({accepted:false,reason:process.argv[1]}))"`);
    const ran = runCommand({ folder, args: ["hub:decide", "--", "hello"], environment: {}, timeoutMs: 10_000 });
    expect(ran).toEqual({ stdout: '{"accepted":false,"reason":"hello"}\n' });
  });

  it("a command that times out, exits with an error, or has no folder has failed", () => {
    const slow = folderWith(`node -e "setTimeout(() => {}, 10000)"`);
    expect(runCommand({ folder: slow, args: ["hub:decide"], environment: {}, timeoutMs: 300 })).toBe("failed");
    const broken = folderWith(`node -e "process.exit(1)"`);
    expect(runCommand({ folder: broken, args: ["hub:decide"], environment: {}, timeoutMs: 10_000 })).toBe("failed");
    expect(runCommand({ folder: join(tempDir(), "missing"), args: ["hub:decide"], environment: {}, timeoutMs: 10_000 })).toBe("failed");
  });
});

// Runs only when APPROVAL_DESK_FOLDER points at an approval-desk checkout that has its
// door. It decides on a fresh temp copy of approval-desk's overnight queue, never its real database.
const approvalDesk = approvalDeskFolder();

describe.runIf(approvalDesk !== null)("approval-desk's own command, on a temp copy of its seeded queue", () => {
  it("an approval made at the hub shows up in approval-desk's logbook; a second one is refused", async () => {
    const folder = approvalDesk as string;
    const databasePath = join(tempDir(), "queue.db");
    execFileSync(process.execPath, ["scripts/prepare-queue.ts", databasePath], { cwd: folder, stdio: "ignore" });
    const { desk } = hub(approvalDeskRealDoor({ folder, databasePath }));

    const outcome = await decideAtTheDesk(desk, { project: "approval-desk", lineId: "7", choice: "approve" });
    expect(outcome).toMatchObject({ outcome: "accepted" });

    const logbook = new DatabaseSync(databasePath, { readOnly: true });
    const kinds = logbook.prepare("SELECT kind FROM logbook WHERE request_id = 'REQ-002' ORDER BY id").all();
    logbook.close();
    expect(kinds.map((row) => row.kind)).toEqual(["gate_decision", "human_decision", "refund_done"]);

    const second = hub(approvalDeskRealDoor({ folder, databasePath }));
    expect(await decideAtTheDesk(second.desk, { project: "approval-desk", lineId: "7", choice: "approve" })).toMatchObject({
      outcome: "refused_by_project",
      answer: { reason: "Request REQ-002 was already decided" },
    });
  });
});
