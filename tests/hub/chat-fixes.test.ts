import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askOwner } from "../../scripts/hub/chat-approvals";
import { houseNoteName } from "../../scripts/hub/house-notes";
import { PARALLEL_SESSION, agentSessionsOf, carrierTokenOf, chatOfHouse, runParallel, sendToHouse, stopHouseChat } from "../../scripts/hub/talk-to-house";
import { argAfter, breakPlace, chatNote, cleanBreakFolders } from "./break/break-desk";

// Step 63b: the chat fixes the break tests pinned, from the sides those tests don't reach.

afterEach(() => {
  vi.restoreAllMocks();
  cleanBreakFolders();
});

const P = "kite-shop";
const STARTED = { runId: "run-1", startedAt: "2026-12-11T09:00:00Z", agent: "hexx", message: "hi", linesBefore: 0 };

describe("a cut approval request", () => {
  it("comes with its whole text", async () => {
    const place = breakPlace();
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    writeFileSync(chatNote(place, P, "started"), JSON.stringify({ ...STARTED, pid: process.pid, carrier: carrierTokenOf(process.pid) }));
    const command = `echo ok${" ".repeat(250)}; rm -rf ./build`;
    const clock = { timeoutMs: 300, checkEveryMs: 5, makeId: () => "aaaaaaaa-bbbb-4ccc-8ddd-000000000001", now: () => new Date() };
    const asked = askOwner({ chatsFolder: place.desk.chatsFolder, project: P, runId: "run-1", agent: "hexx" }, "Bash", { command }, clock);
    let approvals = chatOfHouse(place.desk, P).approvals;
    for (let tries = 0; approvals.length === 0 && tries < 100; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      approvals = chatOfHouse(place.desk, P).approvals;
    }
    const [request] = approvals;
    expect(request).toMatchObject({ truncated: true, fullWords: `Hexx wants to run ${command}` });
    expect(request.words.length).toBeLessThanOrEqual(200);
    expect(request.words.endsWith("…")).toBe(true);
    await asked;
  });
});

describe("a started note's pid", () => {
  it("whose process is no longer the carrier: not running, never signalled, and the note is closed", async () => {
    const stranger = spawn("sleep", ["30"]);
    try {
      const place = breakPlace();
      mkdirSync(place.desk.chatsFolder, { recursive: true });
      writeFileSync(chatNote(place, P, "started"), JSON.stringify({ ...STARTED, pid: stranger.pid, carrier: carrierTokenOf(process.pid) }));
      expect(chatOfHouse(place.desk, P).running).toBe(false);
      const kill = vi.spyOn(process, "kill");
      expect(stopHouseChat(place.desk, P)).toEqual({ stopped: false });
      expect(kill.mock.calls.filter(([, signal]) => signal === "SIGTERM")).toEqual([]);
      expect(JSON.parse(readFileSync(chatNote(place, P, "done"), "utf8"))).toEqual({ runId: "run-1", exitCode: null });
    } finally {
      stranger.kill("SIGKILL");
      await once(stranger, "exit");
    }
  });

  it("from before the carrier was kept is never trusted", () => {
    const place = breakPlace();
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    writeFileSync(chatNote(place, P, "started"), JSON.stringify({ ...STARTED, pid: process.pid }));
    expect(chatOfHouse(place.desk, P).running).toBe(false);
  });
});

describe("the .starting lock", () => {
  it("is taken over by a send once it's older than two minutes, and not before", () => {
    const place = breakPlace();
    const lock = join(place.desk.chatsFolder, `${P}.starting`);
    mkdirSync(lock, { recursive: true });
    expect(sendToHouse(place.desk, P, "hi")).toMatchObject({ sent: false });
    const old = new Date(Date.now() - 3 * 60 * 1000);
    utimesSync(lock, old, old);
    expect(sendToHouse(place.desk, P, "hi")).toMatchObject({ sent: true });
  });
});

describe("notes kept before step 63b", () => {
  it("an old Parallel session key is still the Parallel run's", () => {
    const place = breakPlace();
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    const old = "aaaaaaaa-bbbb-4ccc-8ddd-000000000009";
    writeFileSync(join(place.desk.chatsFolder, "sessions.json"), JSON.stringify({ sessions: { [P]: { parallel: old } } }));
    expect(agentSessionsOf(place.desk.chatsFolder, P)).toEqual({ [PARALLEL_SESSION]: old });
    runParallel(place.desk, P);
    expect(argAfter(place.launches[0].command, "--session-id") ?? argAfter(place.launches[0].command, "--resume")).toBe(old);
  });

  it("an uppercase house's notes under its old name are moved to its new one", () => {
    const place = breakPlace(["Kite"]);
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    writeFileSync(join(place.desk.chatsFolder, "Kite.started.json"), JSON.stringify({ ...STARTED, pid: 1 }));
    expect(chatOfHouse(place.desk, "Kite").lastAgent).toMatchObject({ agent: "hexx" });
    expect(houseNoteName("Kite")).toMatch(/^kite@[0-9a-f]{8}$/);
    expect(houseNoteName("kite-shop")).toBe("kite-shop");
    expect(JSON.parse(readFileSync(join(place.desk.chatsFolder, `${houseNoteName("Kite")}.started.json`), "utf8")).runId).toBe("run-1");
  });
});
