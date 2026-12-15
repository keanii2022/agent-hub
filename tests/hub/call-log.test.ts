import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { callLogOf, issueLogFileOf, logCallEvent, logPhoneCallEvents, reportIssue } from "../../lib/hub/call-log";
import { logOwnerSaid } from "../../lib/hub/owner-log";

const folders: string[] = [];
function freshFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "call-log-"));
  folders.push(folder);
  return folder;
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const NOW = new Date("2026-12-15T08:43:40.000Z");

describe("the call log (step 114)", () => {
  it("keeps the phone's events with their own times and plain details only", () => {
    const data = freshFolder();
    const kept = logPhoneCallEvents(
      data,
      { call: "abc", events: [{ kind: "mute", atMs: NOW.getTime() - 5000, phase: "listening" }, { kind: "turn-sent", why: "mute", seconds: 1.23456, nested: { no: 1 }, "bad key": 1 }, { nope: true }, "junk"] },
      NOW,
    );
    expect(kept).toBe(2);
    const log = callLogOf(data, new Date(0));
    expect(log).toEqual([
      { at: "2026-12-15T08:43:35.000Z", call: "abc", from: "phone", kind: "mute", phase: "listening" },
      { at: NOW.toISOString(), call: "abc", from: "phone", kind: "turn-sent", why: "mute", seconds: 1.235 },
    ]);
  });

  it("saves a problem report with what happened in the minutes before it", () => {
    const data = freshFolder();
    logCallEvent(data, "call", "mac", "heard", { raw: "Hello Hello Hello", heard: "Hello" }, new Date(NOW.getTime() - 60_000));
    logCallEvent(data, "call", "mac", "heard", { heard: "long ago" }, new Date(NOW.getTime() - 3_600_000));
    logOwnerSaid(data, "hall", "Hello", new Date(NOW.getTime() - 59_000));
    expect(reportIssue(data, { text: "   ", screen: "hall" }, NOW)).toBe(false);
    expect(reportIssue(data, { text: "it stopped hearing me", screen: "hall-call" }, NOW)).toBe(true);
    const [report] = readFileSync(issueLogFileOf(data), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(report).toMatchObject({ text: "it stopped hearing me", screen: "hall-call" });
    expect(report.recent.map((entry: { kind: string }) => entry.kind)).toEqual(["heard", "said"]);
  });
});
