import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clockRowsOf, educationRowsOf, usedRowsOf, marksAfter, notionPropertiesOf, ownerRowsOf, runRowsOf, unsentRowsOf } from "../../scripts/hub/notion-logs";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));
function hubData(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-log-notion-"));
  folders.push(folder);
  writeFileSync(join(folder, "crew-clock.log"), [
    '2026-12-15T08:00:00.000Z {"outcome":"started","job":{"kind":"round","project":"life-plan"},"words":"Started an improvement round in life-plan."}',
    "crew school: hexx learned something",
    "2026-12-15T09:00:00.000Z The Mac is on battery, so the crew sits this one out.",
  ].join("\n"));
  writeFileSync(join(folder, "hub-log.jsonl"), '{"at":"2026-12-15T08:11:00.000Z","kind":"run_finished","project":"life-plan","job":"improve round","runId":"r1","outcome":"ok","durationMs":666016,"costUsd":6.6637}\n');
  writeFileSync(join(folder, "hub-events.jsonl"), '{"at":"2026-12-15T08:12:00.000Z","kind":"skipped","project":"approval-desk","words":"Skipped while you were away: Bash git status"}\n{"at":"2026-12-15T08:13:00.000Z","kind":"run_started","project":"x"}\n');
  writeFileSync(join(folder, "owner-log.jsonl"), '{"at":"2026-12-15T08:42:00.000Z","kind":"tap","button":"music","label":"Music: Chill","screen":"home"}\n{"at":"2026-12-15T08:53:00.000Z","kind":"said","where":"hall","text":"Maya, yes"}\n');
  mkdirSync(join(folder, "crew-school", "jig"), { recursive: true });
  writeFileSync(join(folder, "crew-school", "jig", "learned.md"), "## 2026-12-15 premortem\n\nPicture the plan dead.\n");
  return folder;
}

describe("hub logs into the Notion database", () => {
  it("turns each log into rows tagged by concern, from the real lines only", () => {
    const data = hubData();
    const clock = clockRowsOf(data);
    expect(clock.map((row) => row.what)).toEqual(["Started an improvement round in life-plan.", "The Mac is on battery, so the crew sits this one out."]);
    expect(clock[1].outcome).toBe("skipped");
    const runs = runRowsOf(data);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ concern: "Runs", project: "life-plan", outcome: "ok", cost: 6.66, minutes: 11.1 });
    expect(runs[1]).toMatchObject({ outcome: "skipped", project: "approval-desk" });
    expect(ownerRowsOf(data).map((row) => [row.outcome, row.what])).toEqual([["tap", "Music: Chill"], ["said", "Maya, yes"]]);
    expect(educationRowsOf(data)[0]).toMatchObject({ concern: "Education", agent: "jig" });
  });

  it("sends each row once, oldest first, and picks up only newer lines next time", () => {
    const data = hubData();
    const all = [...clockRowsOf(data), ...runRowsOf(data), ...ownerRowsOf(data), ...educationRowsOf(data)];
    const first = unsentRowsOf(all, { sentUpTo: {}, educationSent: [] });
    expect(first).toHaveLength(all.length);
    expect(first.map((row) => row.at)).toEqual([...first.map((row) => row.at)].sort());
    expect(unsentRowsOf(all, marksAfter({ sentUpTo: {}, educationSent: [] }, first))).toEqual([]);
  });

  it("writes Notion properties with the database's column names", () => {
    const [row] = runRowsOf(hubData());
    expect(notionPropertiesOf(row)).toMatchObject({ What: "improve round finished", Concern: "Runs", "date:When:start": "2026-12-15T08:11:00.000Z", Outcome: "ok", Cost: 6.66 });
  });
});

import { plainWordsOf } from "../../scripts/hub/notion-logs";
describe("plainWordsOf", () => {
  it("turns paths and commands into plain words", () => {
    expect(plainWordsOf("Skipped while you were away: Edit /Users/x/Projects/boxcutter/lib/agent/rules.ts")).toBe("Skipped while you were away: an edit to rules.ts");
    expect(plainWordsOf("Skipped while you were away: Bash git -C .claude/worktrees/a status -s")).toBe("Skipped while you were away: a git command");
    expect(plainWordsOf("Started /parallel in demo-day.")).toBe("Started /parallel in demo-day.");
  });

  it("turns a used.jsonl line into a used lesson row", () => {
    const data = mkdtempSync(join(tmpdir(), "used-"));
    mkdirSync(join(data, "crew-school", "maya"), { recursive: true });
    writeFileSync(join(data, "crew-school", "maya", "learned.md"), "## 2026-12-10\nSIFT\n");
    writeFileSync(join(data, "crew-school", "maya", "used.jsonl"), JSON.stringify({ at: "2026-12-15T10:00:00Z", lesson: "SIFT check", how: "checked a pricing claim" }) + "\n");
    expect(usedRowsOf(data)).toEqual([expect.objectContaining({ outcome: "used", agent: "maya", what: "Used: SIFT check" })]);
  });
});

describe("syncLogsToNotion", () => {
  it("names the Notion database the way it reads in Notion (Crew Log)", async () => {
    const { LOG_DATABASE_NAME, syncLogsToNotion } = await import("../../scripts/hub/notion-logs");
    const folder = mkdtempSync(join(tmpdir(), "notion-sync-"));
    expect(LOG_DATABASE_NAME).toBe("Crew Log");
    expect(syncLogsToNotion(folder)).toBe("Crew Log: no Notion database set");
    rmSync(folder, { recursive: true, force: true });
  });
});
