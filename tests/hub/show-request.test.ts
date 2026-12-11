import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SHOW_REQUEST_FRESH_MS, requestShow, showRequestFileOf, takeShowRequest } from "../../lib/hub/show-request";
import { DESKTOP_FAILED_WORDS, REFRESH_FAILED_WORDS, REFRESH_WIDGET, SHOW_DESKTOP, showHub, type ShellCommand } from "../../scripts/hub/show-hub";

const PRESSED = new Date("2026-12-10T09:00:00Z");
const later = (ms: number) => new Date(PRESSED.getTime() + ms);

let folder: string;
let file: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "hub-show-"));
  file = showRequestFileOf(join(folder, "hub.sqlite"));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("the show request file", () => {
  it("sits next to the hub's record", () => {
    expect(file).toBe(join(folder, "show-request.json"));
  });

  it("is taken once while fresh, then gone", () => {
    requestShow(file, PRESSED);
    expect(takeShowRequest(file, later(20_000))).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(takeShowRequest(file, later(20_000))).toBe(false);
  });

  it("counts right up to the fresh limit, not after", () => {
    requestShow(file, PRESSED);
    expect(takeShowRequest(file, later(SHOW_REQUEST_FRESH_MS))).toBe(true);
    requestShow(file, PRESSED);
    expect(takeShowRequest(file, later(SHOW_REQUEST_FRESH_MS + 1))).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it("means nothing when missing or unreadable, and an unreadable one is cleared", () => {
    expect(takeShowRequest(file, PRESSED)).toBe(false);
    writeFileSync(file, "not json");
    expect(takeShowRequest(file, PRESSED)).toBe(false);
    expect(existsSync(file)).toBe(false);
    writeFileSync(file, JSON.stringify({ at: "someday" }));
    expect(takeShowRequest(file, PRESSED)).toBe(false);
  });

  it("makes the record's folder when it isn't there yet", () => {
    const deeper = showRequestFileOf(join(folder, "new", "hub.sqlite"));
    requestShow(deeper, PRESSED);
    expect(JSON.parse(readFileSync(deeper, "utf8"))).toEqual({ at: PRESSED.toISOString() });
  });
});

describe("hub:show", () => {
  it("leaves the request, wakes the widget, then shows the desktop", async () => {
    const ran: ShellCommand[] = [];
    const problems = await showHub({ requestFile: file, now: PRESSED, run: async (command) => void ran.push(command) });
    expect(problems).toEqual([]);
    expect(ran).toEqual([REFRESH_WIDGET, SHOW_DESKTOP]);
    expect(takeShowRequest(file, later(1000))).toBe(true);
  });

  it("asks Übersicht to refresh only the agent-hub widget, and only while it runs", () => {
    const script = REFRESH_WIDGET.args.filter((_, index) => index % 2 === 1).join("\n");
    expect(script).toBe(
      'if application id "tracesOf.Uebersicht" is running then\ntell application id "tracesOf.Uebersicht" to refresh widget id "agent-hub-widget-index-jsx"\nend if',
    );
  });

  it("keeps the request when neither command works, and says so", async () => {
    const problems = await showHub({ requestFile: file, now: PRESSED, run: async () => Promise.reject(new Error("no")) });
    expect(problems).toEqual([REFRESH_FAILED_WORDS, DESKTOP_FAILED_WORDS]);
    expect(takeShowRequest(file, later(1000))).toBe(true);
  });
});
