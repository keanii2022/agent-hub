import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import {
  MESSAGE_LETTERS_AT_MOST,
  PARALLEL_SESSION,
  agentSessionsOf,
  chatOfHouse,
  isParallelRunning,
  runParallel,
  sendToHouse,
  stopHouseChat,
  turnsOfSession,
} from "../../../scripts/hub/talk-to-house";
import { argAfter, breakPlace, chatNote, cleanBreakFolders, endReply } from "./break-desk";

afterEach(cleanBreakFolders);

const P = "kite-shop";
const STILL = /still answering/;

describe("double sends", () => {
  it("refuses a second send while the first is still being started (same process, re-entrant)", () => {
    const place = breakPlace();
    let inner: unknown = null;
    let innerParallel: unknown = null;
    const launch = place.desk.launch;
    place.desk.launch = (chat) => {
      inner = sendToHouse(place.desk, P, "again");
      innerParallel = runParallel(place.desk, P);
      return launch(chat);
    };
    expect(sendToHouse(place.desk, P, "first")).toMatchObject({ sent: true });
    expect(inner).toMatchObject({ sent: false, reason: expect.stringMatching(STILL) });
    expect(innerParallel).toMatchObject({ sent: false, reason: expect.stringMatching(STILL) });
    expect(place.launches).toHaveLength(1);
  });

  it("refuses a second send while a reply runs, and takes one once it ended", () => {
    const place = breakPlace();
    expect(sendToHouse(place.desk, P, "first")).toMatchObject({ sent: true });
    expect(sendToHouse(place.desk, P, "second")).toMatchObject({ sent: false, reason: expect.stringMatching(STILL) });
    endReply(place, P);
    expect(sendToHouse(place.desk, P, "second")).toMatchObject({ sent: true });
    expect(place.launches).toHaveLength(2);
  });

  // BUG: the ".starting" lock folder has no age check. If the send process dies between
  // mkdir and rmdir (widget's run() killed, node crash, SIGKILL), the house answers
  // "still answering" forever, and Stop can't clear it (nothing is running).
  it("a .starting lock left by a crashed send doesn't block the house forever", () => {
    const place = breakPlace();
    mkdirSync(join(place.desk.chatsFolder, `${P}.starting`), { recursive: true });
    expect(stopHouseChat(place.desk, P)).toEqual({ stopped: false });
    expect(sendToHouse(place.desk, P, "hello?")).toMatchObject({ sent: true });
  });
});

describe("Parallel against a normal reply", () => {
  it("Parallel can't start while a normal reply runs", () => {
    const place = breakPlace();
    sendToHouse(place.desk, P, "hexx, fix it");
    expect(runParallel(place.desk, P)).toMatchObject({ sent: false, reason: expect.stringMatching(STILL) });
    expect(isParallelRunning(place.desk.chatsFolder, P)).toBe(false);
  });

  it("a normal reply can't start while Parallel runs", () => {
    const place = breakPlace();
    expect(runParallel(place.desk, P)).toMatchObject({ sent: true });
    expect(isParallelRunning(place.desk.chatsFolder, P)).toBe(true);
    expect(sendToHouse(place.desk, P, "hexx, quick one")).toMatchObject({ sent: false, reason: expect.stringMatching(STILL) });
  });

  it("after Parallel, a normal reply runs as a crew agent in its own session; after that, Parallel is back on its own", () => {
    const place = breakPlace();
    runParallel(place.desk, P);
    endReply(place, P);
    sendToHouse(place.desk, P, "what did you build?");
    endReply(place, P);
    runParallel(place.desk, P);
    const [parallel, normal, parallelAgain] = place.launches.map((launch) => launch.command);
    expect(parallel).not.toContain("--agent");
    expect(argAfter(normal, "--agent")).toBe("hexx");
    const sessions = agentSessionsOf(place.desk.chatsFolder, P);
    expect(argAfter(parallel, "--session-id")).toBe(sessions[PARALLEL_SESSION]);
    expect(argAfter(normal, "--session-id")).toBe(sessions.hexx);
    expect(sessions.hexx).not.toBe(sessions[PARALLEL_SESSION]);
    expect(parallelAgain).not.toContain("--agent");
    expect(argAfter(parallelAgain, "--session-id") ?? argAfter(parallelAgain, "--resume")).toBe(sessions[PARALLEL_SESSION]);
  });

  it("a plain question right after Parallel goes on in the run's own session, so it knows what it did", () => {
    const place = breakPlace();
    runParallel(place.desk, P);
    endReply(place, P);
    sendToHouse(place.desk, P, "why did you stop?");
    const [parallel, followUp] = place.launches.map((launch) => launch.command);
    expect(followUp).not.toContain("--agent");
    expect(argAfter(followUp, "--resume") ?? argAfter(followUp, "--session-id")).toBe(argAfter(parallel, "--session-id"));
  });

  // BUG: typing "/parallel" in the box (not the button) goes to a crew agent with
  // --agent hexx, under the plain rule and the 25-minute clock. That's the exact mix
  // step 60e moved Parallel away from (a crew agent's rules forbid spawning), and the
  // panel still shows it as the Parallel button's turn.
  it("a typed /parallel never runs inside a crew agent's session", () => {
    const place = breakPlace();
    const outcome = sendToHouse(place.desk, P, "/parallel");
    if (outcome.sent) expect(place.launches[0].command).not.toContain("--agent");
  });

  // BUG: an agent file named "parallel" shares the session key PARALLEL_SESSION, so that
  // crew member resumes the main-thread Parallel session with --agent, the mix the key exists to prevent.
  it("a crew member called parallel never shares the Parallel run's session", () => {
    const place = breakPlace();
    writeFileSync(join(place.desk.claudeHome, "agents", "parallel.md"), "---\nname: parallel\ndescription: Parallel, the Runner. Runs things.\n---\n");
    runParallel(place.desk, P);
    endReply(place, P);
    sendToHouse(place.desk, P, "parallel, hi");
    const [run, crew] = place.launches.map((launch) => launch.command);
    expect(argAfter(crew, "--agent")).toBe("parallel");
    const crewSession = argAfter(crew, "--session-id") ?? argAfter(crew, "--resume");
    expect(crewSession).not.toBe(argAfter(run, "--session-id"));
  });
});

describe("two houses at once", () => {
  it("each house runs, stops and keeps its session on its own", async () => {
    const place = breakPlace(["kite-shop", "garden"]);
    const sleepers = [spawn("sleep", ["30"]), spawn("sleep", ["30"])];
    try {
      place.nextPid.value = sleepers[0].pid!;
      expect(sendToHouse(place.desk, "kite-shop", "hi")).toMatchObject({ sent: true });
      place.nextPid.value = sleepers[1].pid!;
      expect(sendToHouse(place.desk, "garden", "hi")).toMatchObject({ sent: true });
      expect(stopHouseChat(place.desk, "kite-shop")).toEqual({ stopped: true });
      await once(sleepers[0], "exit");
      expect(chatOfHouse(place.desk, "kite-shop").running).toBe(false);
      expect(chatOfHouse(place.desk, "garden").running).toBe(true);
      expect(Object.keys(JSON.parse(readFileSync(join(place.desk.chatsFolder, "sessions.json"), "utf8")).sessions).sort()).toEqual(["garden", "kite-shop"]);
    } finally {
      for (const sleeper of sleepers) sleeper.kill("SIGKILL");
    }
  });

  // BUG (macOS default disk is case-insensitive): chat notes are named by
  // encodeURIComponent(project), which keeps case, so "Kite" and "kite" share one
  // started/done/stream file. One house's reply blocks the other and shows in its chat.
  it("houses whose names differ only in case don't share chat notes", () => {
    const place = breakPlace(["Kite", "kite"]);
    expect(sendToHouse(place.desk, "Kite", "hi")).toMatchObject({ sent: true });
    expect(sendToHouse(place.desk, "kite", "hi")).toMatchObject({ sent: true });
  });
});

describe("what the owner types reaches claude untouched", () => {
  const wipe = ["rm", "-rf", "~"].join(" ");
  const nasty = [
    `$(touch /tmp/pwned) \`id\` ; ${wipe} && echo 'x' "y" \\ | > <`,
    "line one\nline two\r\nline three",
    "-p --dangerously-skip-permissions",
    "שלום ‮evil‬ 漢字 🪁 é",
  ];
  for (const message of nasty) {
    it(`passes ${JSON.stringify(message.slice(0, 24))} as one argument after --`, () => {
      const place = breakPlace();
      expect(sendToHouse(place.desk, P, message)).toMatchObject({ sent: true });
      const command = place.launches[0].command;
      expect(command.at(-2)).toBe("--");
      expect(command.at(-1)).toBe(message.trim());
      expect(JSON.parse(readFileSync(chatNote(place, P, "started"), "utf8")).message).toBe(message.trim());
    });
  }

  it("refuses 1 MB of text without starting anything, and takes exactly the cap", () => {
    const place = breakPlace();
    expect(sendToHouse(place.desk, P, "a".repeat(1024 * 1024))).toMatchObject({ sent: false, reason: expect.stringMatching(/too long/) });
    expect(sendToHouse(place.desk, P, "a".repeat(MESSAGE_LETTERS_AT_MOST))).toMatchObject({ sent: true });
    expect(place.launches).toHaveLength(1);
  });

  it("refuses whitespace-only and a house that isn't on the street", () => {
    const place = breakPlace();
    expect(sendToHouse(place.desk, P, " \n\t ")).toMatchObject({ sent: false });
    expect(sendToHouse(place.desk, "../../etc", "hi")).toMatchObject({ sent: false, reason: expect.stringMatching(/no house/) });
    expect(place.launches).toHaveLength(0);
  });
});

describe("the owner's words in the saved conversation", () => {
  // BUG: turnsOfSession drops any owner text that starts with "<" (meant for the CLI's own
  // "<command-name>" markers), so "<div> is broken" vanishes from the chat once the reply
  // is saved, and from the thread the next agent gets.
  it("a message that starts with < still shows after it's saved", () => {
    const saved = [JSON.stringify({ type: "user", timestamp: "2026-12-11T09:00:00Z", message: { role: "user", content: "<div> overflows on mobile, fix it" } })];
    expect(turnsOfSession(saved)).toEqual([{ who: "you", text: "<div> overflows on mobile, fix it", at: "2026-12-11T09:00:00Z" }]);
  });
});
