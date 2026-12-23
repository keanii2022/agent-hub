import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CREW_SHARE_OF_WINDOW, UNKNOWN_RESET_REST_MS, crewPausedWords, resetAfter, restingNow, ownerPausedWords, crewWindowOf, pushCrewWindow, rememberWindowUse, unpushCrewWindow, weekUsedOf, windowUseInStream } from "../../scripts/hub/window-budget";

const NOW = new Date("2026-12-14T10:00:00Z");
const IN_AN_HOUR = NOW.getTime() / 1000 + 3600;
const temporaryFolders: string[] = [];

function chatsFolder(): string {
  const root = mkdtempSync(join(tmpdir(), "window-budget-"));
  temporaryFolders.push(root);
  const chats = join(root, "data", "chats");
  mkdirSync(chats, { recursive: true });
  return chats;
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function limitLine(utilization: number, resetsAt: number, status = "allowed"): string {
  return JSON.stringify({
    type: "rate_limit_event",
    rate_limit_info: { status, resetsAt, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization, resetsAt, status }, seven_day: { utilization: 0.9, resetsAt: resetsAt + 99999, status: "allowed" } } },
  });
}

describe("reading the week's usage (step 173)", () => {
  it("keeps the weekly reading beside the 5-hour one, and forgets it once the week starts over", () => {
    const chats = chatsFolder();
    expect(weekUsedOf(chats, NOW)).toBe(0);
    rememberWindowUse(chats, limitLine(0.2, IN_AN_HOUR));
    expect(weekUsedOf(chats, NOW)).toBe(0.9);
    expect(crewWindowOf(chats, NOW).used).toBe(0.2);
    expect(weekUsedOf(chats, new Date((IN_AN_HOUR + 100_000) * 1000))).toBe(0);
  });
});

describe("reading the 5-hour window from a reply's stream", () => {
  it("takes the five-hour window, never the seven-day one, and the newest reading in the stream", () => {
    const stream = ["{\"type\":\"system\"}", limitLine(0.2, IN_AN_HOUR), "not json", limitLine(0.35, IN_AN_HOUR)].join("\n");
    expect(windowUseInStream(stream)).toEqual({ used: 0.35, resetsAt: IN_AN_HOUR });
  });

  it("reads a later window over an earlier one even when it's used less, and a rejected window as full", () => {
    expect(windowUseInStream([limitLine(0.9, IN_AN_HOUR - 18000), limitLine(0.1, IN_AN_HOUR)].join("\n"))).toEqual({ used: 0.1, resetsAt: IN_AN_HOUR });
    expect(windowUseInStream(limitLine(0.5, IN_AN_HOUR, "rejected"))?.used).toBe(1);
  });

  it("finds nothing in a stream with no limit event", () => {
    expect(windowUseInStream("")).toBeNull();
    expect(windowUseInStream("{\"type\":\"rate_limit_event\"}")).toBeNull();
  });
});

describe("the crew's share of the window", () => {
  it("starts at about 60%", () => {
    expect(CREW_SHARE_OF_WINDOW).toBe(0.6);
  });

  it("reads the house streams and the hall stream, and lets work start under the share", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.3, IN_AN_HOUR));
    mkdirSync(join(chats, "..", "hall"), { recursive: true });
    writeFileSync(join(chats, "..", "hall", "reply.stream.jsonl"), limitLine(0.45, IN_AN_HOUR));
    expect(crewWindowOf(chats, NOW)).toEqual({ used: 0.45, share: 0.6, resetsAt: IN_AN_HOUR, paused: false, pushed: false });
    expect(crewPausedWords(chats, NOW)).toBeNull();
  });

  it("rests at the share and says when it picks back up", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.6, IN_AN_HOUR));
    expect(crewWindowOf(chats, NOW).paused).toBe(true);
    expect(crewPausedWords(chats, NOW)).toMatch(/^The crew's used its 60% of this 5-hour window, so it's resting\. It picks back up at \d{1,2}:\d{2} [AP]M\.$/);
  });

  it("counts a window that has already reset as unused", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.95, NOW.getTime() / 1000 - 1));
    expect(crewWindowOf(chats, NOW)).toEqual({ used: 0, share: 0.6, resetsAt: null, paused: false, pushed: false });
    expect(crewPausedWords(chats, NOW)).toBeNull();
  });

  it("keeps a stream's reading before the stream is emptied, and never lowers a reading within one window", () => {
    const chats = chatsFolder();
    rememberWindowUse(chats, limitLine(0.7, IN_AN_HOUR));
    rememberWindowUse(chats, limitLine(0.2, IN_AN_HOUR));
    rememberWindowUse(chats, "");
    expect(JSON.parse(readFileSync(join(chats, "window-use.json"), "utf8"))).toEqual({ used: 0.7, resetsAt: IN_AN_HOUR });
    expect(crewWindowOf(chats, NOW).paused).toBe(true);
  });

  it("knows nothing yet with no readings, and lets work start", () => {
    expect(crewWindowOf(chatsFolder(), NOW)).toEqual({ used: 0, share: 0.6, resetsAt: null, paused: false, pushed: false });
  });
});

describe("pushing the crew past its share", () => {
  it("lets work start past the share for this window, and turns back off", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.7, IN_AN_HOUR));
    expect(pushCrewWindow(chats, NOW)).toEqual({ used: 0.7, share: 0.6, resetsAt: IN_AN_HOUR, paused: false, pushed: true });
    expect(JSON.parse(readFileSync(join(chats, "window-push.json"), "utf8"))).toEqual({ resetsAt: IN_AN_HOUR });
    expect(crewPausedWords(chats, NOW)).toBeNull();
    expect(unpushCrewWindow(chats, NOW)).toEqual({ used: 0.7, share: 0.6, resetsAt: IN_AN_HOUR, paused: true, pushed: false });
    expect(crewPausedWords(chats, NOW)).not.toBeNull();
  });

  it("still rests when the account's own window is full or rejected", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.5, IN_AN_HOUR, "rejected"));
    expect(pushCrewWindow(chats, NOW)).toMatchObject({ paused: true, pushed: true });
    expect(crewPausedWords(chats, NOW)).toMatch(/^This 5-hour window is used up, so the crew's resting\. It picks back up at \d{1,2}:\d{2} [AP]M\.$/);
  });

  it("ignores a push saved for an earlier window", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "window-push.json"), JSON.stringify({ resetsAt: IN_AN_HOUR - 18000 }));
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.7, IN_AN_HOUR));
    expect(crewWindowOf(chats, NOW)).toMatchObject({ paused: true, pushed: false });
  });

  it("can't push with no window reading", () => {
    const chats = chatsFolder();
    expect(pushCrewWindow(chats, NOW)).toBeNull();
    expect(crewWindowOf(chats, NOW).pushed).toBe(false);
  });
});

describe("Keani's own use of the window", () => {
  it("goes past the crew's share and stops only when the window is used up or rejected", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.95, IN_AN_HOUR));
    expect(crewPausedWords(chats, NOW)).not.toBeNull();
    expect(ownerPausedWords(chats, NOW)).toBeNull();
    writeFileSync(join(chats, "approval-desk.stream.jsonl"), limitLine(0.95, IN_AN_HOUR, "rejected"));
    expect(ownerPausedWords(chats, NOW)).toMatch(/^This 5-hour window is used up\. It picks back up at \d{1,2}:\d{2} [AP]M\.$/);
  });
});

describe("resting on the account's own limits (P1)", () => {
  const WEEKLY = "You've hit your weekly limit · resets 6pm (America/Los_Angeles)";
  const FIVE_HOUR = "You've hit your 5-hour limit · resets 12:30am (America/Los_Angeles)";

  function logRuns(chats: string, runs: object[]): string {
    const data = join(chats, "..");
    writeFileSync(join(data, "hub-log.jsonl"), runs.map((run) => JSON.stringify({ kind: "run_finished", ...run })).join("\n") + "\n");
    return data;
  }

  it("reads the reset time claude names, in its time zone, as the next such moment after the run", () => {
    expect(resetAfter(WEEKLY, new Date("2026-12-16T00:45:00Z"))?.toISOString()).toBe("2026-12-16T02:00:00.000Z");
    expect(resetAfter(FIVE_HOUR, new Date("2026-12-16T05:59:00Z"))?.toISOString()).toBe("2026-12-16T08:30:00.000Z");
    expect(resetAfter("You've hit your weekly limit · resets Dec 20, 6pm (America/Los_Angeles)", new Date("2026-12-16T05:59:00Z"))?.toISOString()).toBe("2026-12-21T02:00:00.000Z");
    expect(resetAfter("You've hit your weekly limit · resets 6:15pm (Not/AZone)", new Date("2026-12-16T00:45:00Z"))).not.toBeNull();
    expect(resetAfter("You've hit your weekly limit", new Date())).toBeNull();
  });

  it("rests until a weekly limit resets, and the crew and the owner both hear why", () => {
    const chats = chatsFolder();
    const data = logRuns(chats, [
      { at: "2026-12-16T00:00:00.000Z", outcome: "ok", job: "clock parallel" },
      { at: "2026-12-16T00:45:00.000Z", outcome: "failed", job: "clock parallel", error: WEEKLY },
    ]);
    const now = new Date("2026-12-16T01:00:00Z");
    expect(restingNow(data, now)).toMatchObject({ until: "2026-12-16T02:00:00.000Z", limit: "weekly" });
    expect(crewPausedWords(chats, now)).toMatch(/^The weekly usage limit is used up, so the crew's resting\. It picks back up at /);
    expect(ownerPausedWords(chats, now)).toBe(restingNow(data, now)?.reason);
    expect(restingNow(data, new Date("2026-12-16T02:00:00Z"))).toBeNull();
  });

  it("stops resting once a run goes through, and looks past other failures to the limit", () => {
    const chats = chatsFolder();
    const now = new Date("2026-12-16T06:10:00Z");
    const data = logRuns(chats, [
      { at: "2026-12-16T05:59:00.000Z", outcome: "failed", job: "improve round", error: FIVE_HOUR },
      { at: "2026-12-16T06:05:00.000Z", outcome: "failed", job: "hall", error: "exit 1" },
    ]);
    expect(restingNow(data, now)).toMatchObject({ limit: "5-hour", until: "2026-12-16T08:30:00.000Z" });
    logRuns(chats, [
      { at: "2026-12-16T05:59:00.000Z", outcome: "failed", job: "improve round", error: FIVE_HOUR },
      { at: "2026-12-16T06:05:00.000Z", outcome: "ok", job: "hall" },
    ]);
    expect(restingNow(data, now)).toBeNull();
  });

  it("rests a while when the words name no reset time, and knows nothing with no log", () => {
    const chats = chatsFolder();
    const data = logRuns(chats, [{ at: "2026-12-16T05:00:00.000Z", outcome: "failed", error: "You've hit your weekly limit" }]);
    expect(restingNow(data, new Date("2026-12-16T05:10:00Z"))?.until).toBe(new Date(Date.parse("2026-12-16T05:00:00Z") + UNKNOWN_RESET_REST_MS).toISOString());
    expect(restingNow(join(chatsFolder(), "nowhere"), NOW)).toBeNull();
  });
});
