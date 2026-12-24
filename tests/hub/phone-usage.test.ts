import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { phoneUsageOf } from "../../scripts/hub/phone-usage";
import { CREW_SHARE_OF_WINDOW, pushCrewWindow, rememberWindowUse } from "../../scripts/hub/window-budget";

const NOW = new Date("2026-12-14T10:00:00Z");
const RESETS_AT = "2026-12-14T11:00:00.000Z";
const RESETS_SECONDS = Date.parse(RESETS_AT) / 1000;
const READ_AT = "2026-12-14T08:30:00.000Z";

let root = "";
let chats = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "phone-usage-"));
  chats = join(root, "data", "chats");
  mkdirSync(chats, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function writeAt(name: string, text: string, at = READ_AT): void {
  writeFileSync(join(chats, name), text);
  utimesSync(join(chats, name), new Date(at), new Date(at));
}

const limitLine = (used: number) =>
  JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: used, resetsAt: RESETS_SECONDS }, seven_day: { utilization: 0.4, resetsAt: RESETS_SECONDS } } } });

describe("the usage the phone shows", () => {
  it("H10: is null with no reading, never 0", () => {
    expect(phoneUsageOf(chats, NOW)).toEqual({ window: null, week: null });
  });

  it("dates an older saved reading by its file", () => {
    writeAt("window-use.json", JSON.stringify({ used: 0.3, resetsAt: RESETS_SECONDS }));
    writeAt("week-use.json", JSON.stringify({ used: 0.5, resetsAt: RESETS_SECONDS }));
    expect(phoneUsageOf(chats, NOW)).toEqual({
      window: { used: 0.3, resetsAt: RESETS_AT, readAt: READ_AT, crewStopsAt: CREW_SHARE_OF_WINDOW },
      week: { used: 0.5, resetsAt: RESETS_AT, readAt: READ_AT },
    });
  });

  it("keeps when a reading was taken, not when it was saved", () => {
    writeAt("boxcutter.stream.jsonl", limitLine(0.2));
    rememberWindowUse(chats, limitLine(0.2));
    writeAt("boxcutter.stream.jsonl", "");
    expect(JSON.parse(readFileSync(join(chats, "window-use.json"), "utf8"))).toEqual({ used: 0.2, resetsAt: RESETS_SECONDS, readAt: READ_AT });
    expect(phoneUsageOf(chats, NOW).week).toEqual({ used: 0.4, resetsAt: RESETS_AT, readAt: READ_AT });
  });

  it("takes a newer reading from a reply still in its stream, and the later time of two that agree", () => {
    writeAt("window-use.json", JSON.stringify({ used: 0.3, resetsAt: RESETS_SECONDS, readAt: READ_AT }));
    writeAt("boxcutter.stream.jsonl", limitLine(0.3), "2026-12-14T09:00:00.000Z");
    expect(phoneUsageOf(chats, NOW).window).toMatchObject({ used: 0.3, readAt: "2026-12-14T09:00:00.000Z" });
    writeAt("boxcutter.stream.jsonl", limitLine(0.45), "2026-12-14T09:30:00.000Z");
    expect(phoneUsageOf(chats, NOW).window).toMatchObject({ used: 0.45, readAt: "2026-12-14T09:30:00.000Z" });
  });

  it("still gives a reading whose window has reset, with its times", () => {
    writeAt("window-use.json", JSON.stringify({ used: 0.9, resetsAt: RESETS_SECONDS, readAt: READ_AT }));
    expect(phoneUsageOf(chats, new Date("2026-12-15T10:00:00Z")).window).toMatchObject({ used: 0.9, resetsAt: RESETS_AT, readAt: READ_AT });
  });

  it("says the crew runs to the end of a window the owner pushed", () => {
    writeAt("window-use.json", JSON.stringify({ used: 0.7, resetsAt: RESETS_SECONDS }));
    pushCrewWindow(chats, NOW);
    expect(phoneUsageOf(chats, NOW).window?.crewStopsAt).toBe(1);
  });

  it("reads a broken file as no reading", () => {
    writeAt("window-use.json", "{oops");
    expect(phoneUsageOf(chats, NOW).window).toBeNull();
  });
});
