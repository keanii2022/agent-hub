import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendCapped } from "../../lib/hub/capped-log";
import { hubDigestOf, hubHealthOf, hubLogFileOf, hubLogOf, hubReportOf, perRunCostsOf, type HubLogEntry } from "../../lib/hub/hub-log";
import { knownButtonsOf, logOwnerSaid, logOwnerTap, ownerLogOf, ownerUsageOf, typedOftenOf, type OwnerSaid } from "../../lib/hub/owner-log";
import { entriesOf, libraryOf } from "../../lib/crew/library";
import { learningFileOf, phoneLearningOf } from "../../scripts/hub/phone-learning";
import { tapOf } from "../../phone/learning.js";

const made: string[] = [];
const PHONE_FOLDER = join(import.meta.dirname, "..", "..", "phone");
const CARRIER = join(import.meta.dirname, "..", "..", "scripts", "hub", "carry-chat.mjs");

function freshFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-log-"));
  made.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 10, minute)).toISOString();

/** Runs the real carrier on a stand-in command that prints `stream` lines and exits with `code`. */
function carry(data: string, stream: object[], code: number, stderr = "", claudeFlags: string[] = []): void {
  const script = `${stream.map((line) => `console.log(${JSON.stringify(JSON.stringify(line))});`).join("")}${stderr === "" ? "" : `console.error(${JSON.stringify(stderr)});`}process.exit(${code});`;
  const spec = {
    runId: "run-1",
    folder: data,
    command: [process.execPath, "-e", script, ...(claudeFlags.length === 0 ? [] : ["--", ...claudeFlags])],
    streamFile: join(data, "stream.jsonl"),
    logFile: join(data, "log.txt"),
    doneFile: join(data, "done.json"),
    timeoutMs: 20_000,
    notice: null,
    hubLog: { file: hubLogFileOf(data), project: "kite-shop", job: "house chat" },
  };
  execFileSync(process.execPath, [CARRIER, JSON.stringify(spec)]);
}

describe("the hub's training log (step 113)", () => {
  it("gets how a run ended from the carrier: outcome, time, cost, and the error when it failed", () => {
    const data = freshFolder();
    carry(data, [{ type: "assistant" }, { type: "result", is_error: false, total_cost_usd: 0.42, result: "done" }], 0);
    carry(data, [], 1, "Error: API overloaded\n");
    carry(data, [{ type: "result", is_error: true, result: "Credit balance too low" }], 0);
    const ends = hubLogOf(data, new Date(0));
    expect(ends).toMatchObject([
      { kind: "run_finished", project: "kite-shop", job: "house chat", outcome: "ok", exitCode: 0, costUsd: 0.42 },
      { outcome: "failed", exitCode: 1, error: "Error: API overloaded" },
      { outcome: "failed", error: "Credit balance too low" },
    ]);
    expect(ends.every((entry) => typeof entry.durationMs === "number")).toBe(true);
    expect(ends[0]).not.toHaveProperty("error");
  });

  it("logs a resumed session's run at its own cost, not the session's running total", () => {
    const data = freshFolder();
    const result = (total: number) => [{ type: "result", is_error: false, total_cost_usd: total, result: "done" }];
    carry(data, result(1.5), 0, "", ["--session-id", "s1"]);
    carry(data, result(1.75), 0, "", ["--resume", "s1"]);
    carry(data, result(0.25), 0, "", ["--session-id", "s2"]);
    carry(data, result(2.5), 0, "", ["--resume", "s1"]);
    expect(hubLogOf(data, new Date(0)).map((entry) => [entry.sessionId, entry.costUsd, entry.sessionCostUsd])).toEqual([
      ["s1", 1.5, 1.5],
      ["s1", 0.25, 1.75],
      ["s2", 0.25, 0.25],
      ["s1", 0.75, 2.5],
    ]);
  });

  it("a resumed session first seen after the change counts from the last old line for its project and job", () => {
    const data = freshFolder();
    appendCapped(hubLogFileOf(data), { at: at(0), kind: "run_finished", project: "kite-shop", job: "house chat", outcome: "ok", costUsd: 4 });
    carry(data, [{ type: "result", is_error: false, total_cost_usd: 4.5, result: "done" }], 0, "", ["--resume", "s9"]);
    expect(hubLogOf(data, new Date(0)).at(-1)).toMatchObject({ costUsd: 0.5, sessionCostUsd: 4.5, sessionId: "s9" });
  });

  it("reads old lines that logged the session total as each run's own cost, and leaves new lines alone", () => {
    const run = (minute: number, job: string, costUsd: number, more: Partial<HubLogEntry> = {}): HubLogEntry => ({ at: at(minute), kind: "run_finished", project: "kite", job, outcome: "ok", costUsd, ...more });
    const read = perRunCostsOf([
      run(0, "hall", 5),
      run(1, "hall", 5.25),
      run(2, "house chat", 3),
      run(3, "hall", 5.25),
      run(4, "hall", 1),
      run(5, "improve round", 4),
      run(6, "improve round", 6),
      run(7, "hall", 0.5, { sessionCostUsd: 9 }),
    ]);
    expect(read.map((entry) => entry.costUsd)).toEqual([5, 0.25, 3, 0, 1, 4, 6, 0.5]);
  });

  it("weaves in the diary's asks and waits without writing them twice", () => {
    const data = freshFolder();
    writeFileSync(join(data, "hub-events.jsonl"), `${JSON.stringify({ at: at(1), kind: "asked", project: "kite-shop", words: "Bash: npm test" })}\nnot json\n`);
    appendCapped(hubLogFileOf(data), { at: at(0), kind: "run_finished", job: "hall", outcome: "ok" });
    expect(hubLogOf(data, new Date(0)).map((entry) => entry.kind)).toEqual(["run_finished", "asked"]);
    expect(hubLogOf(data, new Date(at(0)))).toHaveLength(1);
  });

  it("keeps only its newer half past the cap", () => {
    const file = join(freshFolder(), "capped.jsonl");
    for (let line = 0; line < 50; line += 1) appendCapped(file, { at: at(0), line }, 1000);
    expect(statSync(file).size).toBeLessThanOrEqual(1000);
    const kept = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line).line);
    expect(kept.at(-1)).toBe(49);
    expect(kept[0]).toBeGreaterThan(0);
  });

  it("scores each kind of job, never counting the owner's Stop as a failure, and finds the commonest failures and longest waits", () => {
    const run = (job: string, outcome: HubLogEntry["outcome"], minute: number, error?: string): HubLogEntry => ({ at: at(minute), kind: "run_finished", job, outcome, durationMs: 60_000, costUsd: 0.5, ...(error && { error }) });
    const health = hubHealthOf([
      run("parallel", "ok", 1),
      run("parallel", "failed", 2, "exit 1 after 12 tries"),
      run("parallel", "failed", 3, "exit 1 after 30 tries"),
      run("parallel", "stopped", 4),
      run("hall", "ok", 5),
      run("hall", "timed_out", 6),
      { at: at(7), kind: "answered", project: "kite-shop", words: "allow: Bash", waitedMs: 300_000 },
      { at: at(8), kind: "answered", project: "kite-shop", words: "deny: Write", waitedMs: 5_000 },
      { at: at(9), kind: "timed_out", project: "kite-shop", words: "Bash: rm -rf build" },
    ]);
    expect(health.jobs).toEqual([
      { job: "parallel", runs: 4, ok: 1, failed: 2, timedOut: 0, stopped: 1, successRate: 1 / 3, averageMs: 60_000, costUsd: 2 },
      { job: "hall", runs: 2, ok: 1, failed: 0, timedOut: 1, stopped: 0, successRate: 0.5, averageMs: 60_000, costUsd: 1 },
    ]);
    expect(health.failures[0]).toEqual({ words: "parallel: exit # after # tries", count: 2, lastAt: at(3) });
    expect(health.failures.map((failure) => failure.words)).toContain("hall: ran out of time");
    expect(health.failures.map((failure) => failure.words)).toContain("approval timed out: Bash: rm -rf build");
    expect(health.longestWaits.map((wait) => wait.waitedMs)).toEqual([300_000, 5_000]);
    expect(health.approvals).toEqual({ asked: 0, answered: 2, timedOut: 1 });
  });
});

describe("the owner's log and the usage report (step 113)", () => {
  it("logs what the owner says and taps, and skips empty ones", () => {
    const data = freshFolder();
    logOwnerSaid(data, "hall", "  hi crew  ");
    logOwnerSaid(data, "hall", "   ");
    expect(logOwnerTap(data, { button: "shelf", label: "Shelf", screen: "home" })).toBe(true);
    expect(logOwnerTap(data, { button: 3, label: "", screen: "home" })).toBe(false);
    expect(ownerLogOf(data, new Date(0))).toMatchObject([
      { kind: "said", where: "hall", text: "hi crew" },
      { kind: "tap", button: "shelf", label: "Shelf", screen: "home" },
    ]);
  });

  it("knows the page's buttons and the ones the sheets add to More", () => {
    const ids = knownButtonsOf(PHONE_FOLDER).map((button) => button.id);
    expect(ids).toEqual(expect.arrayContaining(["more", "shelf", "learning", "ledger", "music"]));
    expect(knownButtonsOf(PHONE_FOLDER).find((button) => button.id === "learning")?.label).toBe("Learning");
  });

  it("counts taps per button, lists the never-used ones, and finds what the owner keeps typing", () => {
    const tap = (button: string, minute: number) => ({ at: at(minute), kind: "tap" as const, button, label: button, screen: "home" });
    const said = (text: string, minute: number): OwnerSaid => ({ at: at(minute), kind: "said", where: "kite-shop", text });
    const usage = ownerUsageOf([tap("shelf", 1), tap("shelf", 3), tap("more", 2), said("Run the tests!", 4), said("run the tests", 5), said("once more", 6)], PHONE_FOLDER);
    expect(usage.used).toEqual([
      { button: "shelf", label: "shelf", count: 2, lastAt: at(3) },
      { button: "more", label: "more", count: 1, lastAt: at(2) },
    ]);
    expect(usage.neverUsed.map((button) => button.id)).toContain("learning");
    expect(usage.neverUsed.map((button) => button.id)).not.toContain("shelf");
    expect(usage.typedOften).toEqual([{ words: "run the tests", count: 2, lastAt: at(5) }]);
  });

  it("counts a repeated opening three times or more as one ask", () => {
    const said = ["can you check the build", "can you check the logs", "Can you check, the deploy?"].map((text, minute): OwnerSaid => ({ at: at(minute), kind: "said", where: "hall", text }));
    expect(typedOftenOf(said)).toEqual([{ words: "can you check …", count: 3, lastAt: at(2) }]);
  });

  it("makes a short digest for the crew, and nothing when nothing was logged", () => {
    const data = freshFolder();
    expect(hubDigestOf(hubReportOf(data, PHONE_FOLDER))).toBe("");
    const now = new Date();
    for (let run = 0; run < 3; run += 1) appendCapped(hubLogFileOf(data), { at: now.toISOString(), kind: "run_finished", job: "hall", outcome: "ok", durationMs: 1000 });
    logOwnerTap(data, { button: "shelf", label: "Shelf", screen: "home" }, now);
    const digest = hubDigestOf(hubReportOf(data, PHONE_FOLDER, new Date(now.getTime() + 1000)));
    expect(digest).toMatch(/hall: 3 runs, 100% ok/);
    expect(digest).toMatch(/Strong: hall\./);
    expect(digest).toMatch(/1× Shelf/);
    expect(digest).toMatch(/never used: .*Learning/);
  });
});

describe("the Learning sheet's reader (step 113)", () => {
  function school(): string {
    const folder = join(freshFolder(), "crew-school");
    mkdirSync(join(folder, "hexx", "creations", "bridge"), { recursive: true });
    mkdirSync(join(folder, "hexx", "research"), { recursive: true });
    mkdirSync(join(folder, "mello"), { recursive: true });
    writeFileSync(join(folder, "hexx", "learned.md"), "# Hexx's log\n\n## 2026-12-13 Load paths\nBeams carry load.\nhttps://example.org/beams\n\n## 2026-12-14 Joints\nBolted beats glued.\n");
    writeFileSync(join(folder, "hexx", "creations", "bridge", "bridge.svg"), "<svg/>");
    writeFileSync(join(folder, "hexx", "research", "notes.md"), "notes");
    writeFileSync(join(folder, "hexx", "creations", ".hidden"), "x");
    return folder;
  }

  it("reads dated entries and real files per member, and shows an empty member honestly", () => {
    expect(entriesOf("# title\n## 2026-12-13 A\nfirst\n## not dated\nstill A\n## 2026-12-14\nsecond")).toEqual([
      { date: "2026-12-13", text: "A\nfirst\n## not dated\nstill A" },
      { date: "2026-12-14", text: "second" },
    ]);
    const library = libraryOf(school());
    expect(library.map((member) => member.agent)).toEqual(["hexx", "mello"]);
    expect(library[0].entries.map((entry) => entry.date)).toEqual(["2026-12-13", "2026-12-14"]);
    expect(library[0].files.map((file) => [file.path, file.kind]).sort()).toEqual([
      ["creations/bridge/bridge.svg", "creation"],
      ["research/notes.md", "research"],
    ]);
    expect(library[1]).toEqual({ agent: "mello", entries: [], files: [] });
    const phone = phoneLearningOf(school());
    expect(phone.crew[0].entries[0].date).toBe("2026-12-14");
    expect(phoneLearningOf(join(freshFolder(), "none"))).toEqual({ crew: [] });
  });

  it("serves only files inside a member's school folder", () => {
    const folder = school();
    const outside = join(folder, "..", "secret.txt");
    writeFileSync(outside, "secret");
    symlinkSync(outside, join(folder, "hexx", "research", "link.txt"));
    expect(learningFileOf(folder, "hexx", ["creations", "bridge", "bridge.svg"])).toMatchObject({ type: "image/svg+xml", known: true });
    expect(learningFileOf(folder, "hexx", ["learned.md"])).toMatchObject({ type: "text/plain; charset=utf-8" });
    for (const [agent, pieces] of [
      ["hexx", ["..", "..", "secret.txt"]],
      ["..", ["secret.txt"]],
      ["hexx", ["research", "link.txt"]],
      ["hexx", ["creations", ".hidden"]],
      ["hexx", ["research/../../../secret.txt"]],
      ["hexx", ["other.md"]],
      ["hexx", ["research"]],
    ] as [string, string[]][]) {
      expect(learningFileOf(folder, agent, pieces), `${agent}/${pieces.join("/")}`).toBeNull();
    }
  });
});

describe("the phone's tap reporter (step 113)", () => {
  it("names a tapped button by id and label, and ignores taps that aren't on one", () => {
    const button = { id: "shelf", title: "", textContent: "", dataset: {}, getAttribute: (name: string) => (name === "aria-label" ? "Shelf" : null), closest: (which: string) => (which.startsWith("button") ? button : null) };
    expect(tapOf({ closest: () => button }, "home")).toEqual({ button: "shelf", label: "Shelf", screen: "home" });
    expect(tapOf({ closest: () => null }, "home")).toBeNull();
    expect(tapOf(null, "home")).toBeNull();
  });
});
