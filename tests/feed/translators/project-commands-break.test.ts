import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { projectCommandDoor } from "../../../lib/decisions/command-door";
import { decideAtTheDesk, type DecisionDesk } from "../../../lib/decisions/decide";
import type { FeedLine } from "../../../lib/feed/format";
import { openRequestsFrom } from "../../../lib/feed/requests";
import {
  askProject,
  asksAsLines,
  runProjectCommand,
  type AsksReading,
  type ProjectCommandRunner,
} from "../../../lib/feed/translators/project-commands";
import { IN_MEMORY_DATABASE, openHubStore, type HubStore } from "../../../lib/store";

// Trying to break step 38's project commands and the decide door. Every
// command here is a throwaway `node -e` script in a temp folder.

const NOW = new Date("2026-12-09T10:00:00Z");
const COMMANDS = { folder: tmpdir(), asks: ["stand-in"], decide: ["stand-in"] };

const folders: string[] = [];
const stores: HubStore[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  for (const store of stores.splice(0)) store.close();
});

function tempFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-break-"));
  folders.push(folder);
  return folder;
}

function emptyStore(): HubStore {
  const store = openHubStore(IN_MEMORY_DATABASE);
  stores.push(store);
  return store;
}

const node = (script: string) => ({ folder: tempFolder(), args: [process.execPath, "-e", script] });

const ASK = {
  id: "lead-1",
  title: "Cover letter",
  what: "Ready for your eyes",
  choices: [
    { id: "approve", label: "Approve" },
    { id: "changes", label: "Make changes", needsNote: true },
  ],
};

const printing = (...lines: (object | string)[]): ProjectCommandRunner => async () => ({
  stdout: lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n"),
});

async function read(run: ProjectCommandRunner): Promise<AsksReading> {
  return askProject({ project: "pager", commands: COMMANDS, now: () => NOW, run });
}

/** One catch-up round straight into the store, the way the feed hands its lines on. */
function round(store: HubStore, reading: AsksReading, printedBefore: Set<string> | null, at = NOW) {
  const kept = store.readLines({ project: "pager" }).map((stored) => stored.line);
  const result = asksAsLines({ project: "pager", now: () => at }, { ...reading, printedBefore }, kept);
  store.addLines(result.lines);
  return result;
}

const openOf = (store: HubStore) =>
  openRequestsFrom(store.readLines({ project: "pager" }).map((stored) => stored.line));

function deskWith(store: HubStore, run: ProjectCommandRunner): DecisionDesk {
  return {
    store,
    doors: [projectCommandDoor({ project: "pager", commands: COMMANDS, run })],
    realProjects: ["pager"],
    now: NOW,
  };
}

/** A decide command that counts its knocks and says yes. */
function countingYes() {
  const calls: string[] = [];
  const run: ProjectCommandRunner = async ({ input }) => {
    calls.push(input ?? "");
    return { stdout: JSON.stringify({ accepted: true, reason: "Taken" }) };
  };
  return { calls, run };
}

async function storeWithAsk(ask: object = ASK): Promise<{ store: HubStore; line: FeedLine }> {
  const store = emptyStore();
  round(store, await read(printing(ask)), null);
  const [line] = openOf(store);
  return { store, line };
}

describe("runProjectCommand against real misbehaving commands", () => {
  it("a command that prints then hangs is stopped at the timeout and counts as failed", async () => {
    const { folder, args } = node(`console.log('{"id":"a"}'); setInterval(() => {}, 1000);`);
    const started = Date.now();
    expect(await runProjectCommand({ folder, args, timeoutMs: 1500 })).toBe("failed");
    expect(Date.now() - started).toBeLessThan(8000);
  }, 20_000);

  it("a non-zero exit after printing good lines counts as failed, not half-read", async () => {
    const { folder, args } = node(`console.log(${JSON.stringify(JSON.stringify(ASK))}); process.exitCode = 3;`);
    expect(await runProjectCommand({ folder, args, timeoutMs: 10_000 })).toBe("failed");
  }, 20_000);

  it("huge output (2 MB) is cut off as failed, without waiting for the timeout", async () => {
    const { folder, args } = node(`process.stdout.write("x".repeat(2 * 1024 * 1024)); setInterval(() => {}, 1000);`);
    const started = Date.now();
    expect(await runProjectCommand({ folder, args, timeoutMs: 15_000 })).toBe("failed");
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 30_000);

  it("output just under the limit comes through whole, multi-byte text intact across chunks", async () => {
    const { folder, args } = node(`process.stdout.write("€🙂".repeat(100_000));`);
    const ran = await runProjectCommand({ folder, args, timeoutMs: 10_000 });
    expect(ran).not.toBe("failed");
    expect(ran !== "failed" && ran.stdout).toBe("€🙂".repeat(100_000));
  }, 20_000);

  it("a program that doesn't exist counts as failed instead of throwing", async () => {
    const folder = tempFolder();
    expect(await runProjectCommand({ folder, args: ["no-such-program-xyz"], timeoutMs: 5000 })).toBe("failed");
    expect(await runProjectCommand({ folder, args: [], timeoutMs: 5000 })).toBe("failed");
  });

  it("a folder that's gone counts as failed", async () => {
    const folder = join(tempFolder(), "gone");
    expect(await runProjectCommand({ folder, args: [process.execPath, "-e", "1"], timeoutMs: 5000 })).toBe("failed");
  });
});

describe("the decide door hands the note over byte for byte", () => {
  it("quotes, newlines, unicode and $(...) reach the decide command's stdin untouched and run nothing", async () => {
    const folder = tempFolder();
    const seenFile = join(folder, "seen.txt");
    const decide = [
      process.execPath,
      "-e",
      `const fs = require("fs"); const input = fs.readFileSync(0, "utf8"); fs.writeFileSync(${JSON.stringify(seenFile)}, input);` +
        `console.log(JSON.stringify({ accepted: true, reason: "ok" }));`,
    ];
    const note = `He said "no"\nline two\t'single' \\ back € 🙂 $(touch ${join(folder, "pwned")}) \`touch ${join(folder, "pwned2")}\``;
    const { store, line } = await storeWithAsk();
    const desk: DecisionDesk = {
      store,
      doors: [projectCommandDoor({ project: "pager", commands: { folder, asks: ["x"], decide }, timeoutMs: 10_000 })],
      realProjects: ["pager"],
      now: NOW,
    };

    const outcome = await decideAtTheDesk(desk, { project: "pager", lineId: line.id, choice: "changes", note });

    expect(outcome.outcome).toBe("accepted");
    const seen = readFileSync(seenFile, "utf8");
    expect(seen.endsWith("\n")).toBe(true);
    expect(seen.trimEnd().split("\n")).toHaveLength(1);
    expect(JSON.parse(seen)).toEqual({ id: "lead-1", choice: "changes", note: note.trim() });
    expect(existsSync(join(folder, "pwned"))).toBe(false);
    expect(existsSync(join(folder, "pwned2"))).toBe(false);
  }, 20_000);
});

describe("reading what an asks command printed", () => {
  it("keeps the good line when another is cut off half way, and refuses the partial one", async () => {
    const whole = JSON.stringify(ASK);
    const reading = await read(printing(whole.slice(0, 30), ASK));
    expect(reading.asks.map((ask) => ask.id)).toEqual(["lead-1"]);
    expect(reading.refused).toHaveLength(1);
  });

  it("refuses arrays, numbers, null and strings as lines, and throws when that is all there is", async () => {
    await expect(read(printing("[1,2]", "42", "null", '"lead-1"', "true"))).rejects.toThrow(/nothing the hub can read/);
  });

  it("reads Windows line endings", async () => {
    const reading = await read(async () => ({
      stdout: `${JSON.stringify(ASK)}\r\n${JSON.stringify({ ...ASK, id: "lead-2" })}\r\n`,
    }));
    expect(reading.asks.map((ask) => ask.id)).toEqual(["lead-1", "lead-2"]);
    expect(reading.refused).toEqual([]);
  });

  it("an ask whose choices all fail is refused, never shown with fewer buttons", async () => {
    const reading = await read(printing({ ...ASK, choices: [{ id: "ok", label: "OK" }, { id: " bad", label: "Bad" }] }, { ...ASK, id: "b" }));
    expect(reading.asks.map((ask) => ask.id)).toEqual(["b"]);
  });

  it("the same ask id printed twice: one ask, one refusal, and nothing closes that round", async () => {
    const store = emptyStore();
    const other = { ...ASK, id: "other" };
    round(store, await read(printing(ASK, other)), null);
    round(store, await read(printing(ASK)), new Set(["lead-1", "other"]));

    const reading = await read(printing(ASK, { ...ASK, title: "Changed" }));
    expect(reading.asks).toHaveLength(1);
    expect(reading.refused).toHaveLength(1);
    const result = round(store, reading, new Set(["lead-1"]));
    expect(result.lines).toEqual([]);
    expect(openOf(store).map((open) => open.request).sort()).toEqual(["lead-1", "other"]);
  });

  it("an ask that drops out once and comes back is neither closed nor doubled", async () => {
    const store = emptyStore();
    round(store, await read(printing(ASK)), null);
    round(store, await read(printing({ ...ASK, id: "x" })), new Set(["lead-1"]));
    round(store, await read(printing(ASK, { ...ASK, id: "x" })), new Set(["x"]));
    const requests = store.readLines({ project: "pager" }).map((stored) => stored.line.request);
    expect(requests.filter((request) => request === "lead-1")).toHaveLength(1);
    expect(openOf(store).map((open) => open.request).sort()).toEqual(["lead-1", "x"]);
  });

  it("an ask that goes away and comes back twice gets a fresh waiting line each time", async () => {
    const store = emptyStore();
    const other = { ...ASK, id: "x" };
    let at = NOW.getTime();
    const tick = () => new Date((at += 60_000));
    round(store, await read(printing(ASK, other)), null, tick());
    for (let time = 0; time < 2; time++) {
      round(store, await read(printing(other)), new Set(["lead-1", "x"]), tick());
      round(store, await read(printing(other)), new Set(["x"]), tick());
      expect(openOf(store).map((open) => open.request)).toEqual(["x"]);
      round(store, await read(printing(ASK, other)), new Set(["x"]), tick());
      expect(openOf(store).map((open) => open.request).sort()).toEqual(["lead-1", "x"]);
    }
  });
  it("an ask with the longest id the hub accepts can still be answered at the desk", async () => {
    const { store, line } = await storeWithAsk({ ...ASK, id: "a".repeat(150) });
    const { calls, run } = countingYes();
    const outcome = await decideAtTheDesk(deskWith(store, run), { project: "pager", lineId: line.id, choice: "approve" });
    expect(outcome.outcome).toBe("accepted");
    expect(calls).toHaveLength(1);
  });
});

describe("H6: one decision is never sent twice", () => {
  it("two POSTs at once for the same ask knock on the project's door once", async () => {
    const { store, line } = await storeWithAsk();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls: string[] = [];
    const run: ProjectCommandRunner = async ({ input }) => {
      calls.push(input ?? "");
      await gate;
      return { stdout: JSON.stringify({ accepted: true, reason: "Taken" }) };
    };
    const desk = deskWith(store, run);
    const sent = { project: "pager", lineId: line.id, choice: "approve" };

    const both = Promise.all([decideAtTheDesk(desk, sent), decideAtTheDesk(desk, { ...sent })]);
    release();
    const outcomes = (await both).map((outcome) => outcome.outcome).sort();

    expect(calls).toHaveLength(1);
    expect(outcomes).toEqual(["accepted", "already_decided"]);
  });

  it("two different picks at once still send only the first", async () => {
    const { store, line } = await storeWithAsk();
    const { calls, run } = countingYes();
    const desk = deskWith(store, run);
    const outcomes = await Promise.all([
      decideAtTheDesk(desk, { project: "pager", lineId: line.id, choice: "approve" }),
      decideAtTheDesk(desk, { project: "pager", lineId: line.id, choice: "changes", note: "Shorter" }),
    ]);
    expect(calls).toHaveLength(1);
    expect(outcomes.map((outcome) => outcome.outcome)).toEqual(["accepted", "already_decided"]);
  });

  it("a double-click after the door went down is not sent again", async () => {
    const { store, line } = await storeWithAsk();
    let knocks = 0;
    const run: ProjectCommandRunner = async () => {
      knocks++;
      return "failed";
    };
    const desk = deskWith(store, run);
    const sent = { project: "pager", lineId: line.id, choice: "approve" };
    expect((await decideAtTheDesk(desk, sent)).outcome).toBe("door_down");
    expect((await decideAtTheDesk(desk, sent)).outcome).toBe("already_decided");
    expect(knocks).toBe(1);
  });

  it("a choice id that isn't in the list is refused, never sent, and doesn't use up the decision", async () => {
    const { store, line } = await storeWithAsk();
    const { calls, run } = countingYes();
    const desk = deskWith(store, run);
    for (const choice of ["delete-everything", "Approve", "approve ", ""]) {
      const outcome = await decideAtTheDesk(desk, { project: "pager", lineId: line.id, choice });
      expect(["not_offered", "not_understood"]).toContain(outcome.outcome);
    }
    expect(calls).toHaveLength(0);
    expect((await decideAtTheDesk(desk, { project: "pager", lineId: line.id, choice: "approve" })).outcome).toBe("accepted");
  });

  it("a needsNote choice with a blank or whitespace note is refused before anything is sent", async () => {
    const { store, line } = await storeWithAsk();
    const { calls, run } = countingYes();
    const desk = deskWith(store, run);
    for (const note of [undefined, "", "   \n\t "]) {
      const outcome = await decideAtTheDesk(desk, {
        project: "pager",
        lineId: line.id,
        choice: "changes",
        ...(note !== undefined && { note }),
      });
      expect(outcome.outcome).toBe("note_needed");
    }
    expect(calls).toHaveLength(0);
  });

  it("decide output with chatter before the answer is read from the last line; an answer followed by chatter is down", async () => {
    const chatty = await storeWithAsk();
    const okDesk = deskWith(chatty.store, async () => ({ stdout: `npm WARN x\n> script\n{"accepted":true,"reason":"ok"}\n` }));
    expect((await decideAtTheDesk(okDesk, { project: "pager", lineId: chatty.line.id, choice: "approve" })).outcome).toBe("accepted");

    const trailing = await storeWithAsk();
    const downDesk = deskWith(trailing.store, async () => ({ stdout: `{"accepted":true,"reason":"ok"}\nbye\n` }));
    expect((await decideAtTheDesk(downDesk, { project: "pager", lineId: trailing.line.id, choice: "approve" })).outcome).toBe("door_down");
  });

  it("an answer while the asks run is in flight: the stale reading never brings the ask back", async () => {
    const { store, line } = await storeWithAsk();
    let release: (stdout: string) => void = () => {};
    const inFlight = read(() => new Promise((resolve) => (release = (stdout) => resolve({ stdout }))));

    const { calls, run } = countingYes();
    expect((await decideAtTheDesk(deskWith(store, run), { project: "pager", lineId: line.id, choice: "approve" })).outcome).toBe("accepted");
    release(JSON.stringify(ASK));
    round(store, await inFlight, new Set(["lead-1"]));

    expect(openOf(store)).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  /** A slow knock while the ask leaves twice and comes back as a fresh "-again" line. */
  async function answeredWhileItCameBack() {
    const { store, line } = await storeWithAsk();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls: string[] = [];
    const run: ProjectCommandRunner = async ({ input }) => {
      calls.push(input ?? "");
      if (calls.length === 1) await gate;
      return { stdout: JSON.stringify({ accepted: true, reason: "Taken" }) };
    };
    const desk = deskWith(store, run);
    const first = decideAtTheDesk(desk, { project: "pager", lineId: line.id, choice: "approve" });
    const other = { ...ASK, id: "x" };
    round(store, await read(printing(other)), new Set(["lead-1"]), new Date("2026-12-09T10:00:05Z"));
    round(store, await read(printing(other)), new Set(["x"]), new Date("2026-12-09T10:00:10Z"));
    round(store, await read(printing(ASK, other)), new Set(["x"]), new Date("2026-12-09T10:00:15Z"));
    release();
    expect((await first).outcome).toBe("accepted");
    return { store, desk, calls };
  }

  it("an ask that leaves and comes back while its answer is being carried is not sent a second time", async () => {
    const { store, desk, calls } = await answeredWhileItCameBack();
    const again = openOf(store).find((open) => open.request === "lead-1");
    if (again !== undefined) {
      expect((await decideAtTheDesk(desk, { project: "pager", lineId: again.id, choice: "approve" })).outcome).toBe("already_decided");
    }
    expect(calls).toHaveLength(1);
  });

  // Bug: the "-answered" line closes only the old line, so the "-again" line that came back mid-knock stays on the desk as a dead ask nobody can answer.
  it.fails("an ask answered while it came back is off the desk afterwards", async () => {
    const { store } = await answeredWhileItCameBack();
    expect(openOf(store).map((open) => open.request)).not.toContain("lead-1");
  });
});
