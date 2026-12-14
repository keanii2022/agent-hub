import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createSurface, colourAt, fillRect, palette, setPixel } from "../../lib/village/engine";
import { hallCommandFor, hallTurnShownOf, ideaTextOf } from "../../widget/chat.js";
import { HALL_AREA, hallDrawable, hallWalkersAt } from "../../widget/street.js";

const REPO = join(import.meta.dirname, "..", "..");
const run = promisify(execFile);
const SCRIPT = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/hall-chat.ts"];

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** The hall command as the widget runs it, on a hub and a Claude home of its own. */
function hallFromTheShell() {
  const folder = mkdtempSync(join(tmpdir(), "hall-chat-"));
  folders.push(folder);
  const env = { ...process.env, HUB_DATABASE_PATH: join(folder, "hub.db"), CLAUDE_CONFIG_DIR: join(folder, "claude") };
  return async (...args: string[]) => {
    const { stdout } = await run(process.execPath, [...SCRIPT, ...args], { cwd: REPO, env });
    return JSON.parse(stdout.trim().split("\n").at(-1) ?? "null");
  };
}

const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

describe("the hall command", () => {
  it("refuses what it doesn't know, a missing or extra word, and an empty one", async () => {
    const hall = hallFromTheShell();
    const notUnderstood = { sent: false, reason: expect.stringMatching(/didn't understand/) };
    for (const args of [[], ["dance"], ["send"], ["read", "extra"], ["keep", "x"], ["idea", base64("a"), "more"], ["open", "  "], ["dance", "x"]]) {
      expect(await hall(...args)).toEqual(notUnderstood);
    }
  }, 30000);

  it("reads the hall, starts a new topic, and takes an idea sent as base64", async () => {
    const hall = hallFromTheShell();
    const now = await hall("read");
    expect(now).toMatchObject({ topic: { id: expect.any(String), title: expect.any(String) }, turns: [], answering: false });
    expect(await hall("new")).toMatchObject({ switched: true, now: { turns: [] } });
    expect(await hall("idea", base64("a kite shop, it's cheap"))).toEqual({ added: true });
    expect(await hall("stop")).toEqual({ stopped: false });
    expect(await hall("full-view")).toEqual({ sent: false, reason: "Say something in the hall first." });
    expect(await hall("open", "no-such-topic")).toMatchObject({ switched: false });
  }, 30000);
});

describe("the hall's widget helpers", () => {
  it("quotes its calls, and carries a message or an idea as base64", () => {
    expect(hallCommandFor("hall", "read")).toBe("hall read");
    expect(hallCommandFor("hall", "send", "it's ok")).toBe(`hall send '${base64("it's ok")}'`);
    expect(hallCommandFor("hall", "idea", "é")).toBe(`hall idea '${base64("é")}'`);
    expect(hallCommandFor("hall", "open", "a'b")).toBe("hall open 'a'\\''b'");
  });

  it("shows each turn with who said it, their role from the roster, and a landed turn as its own card", () => {
    const roster = [{ agent: "hexx", name: "Hexx", role: "Builder" }];
    expect(hallTurnShownOf({ who: "agent", agent: "hexx", name: "Hexx", text: "On it.", at: "" }, roster)).toEqual({ who: "agent", name: "Hexx", role: "Builder", agent: "hexx", text: "On it." });
    expect(hallTurnShownOf({ who: "agent", agent: "nobody", name: "Nobody", text: "hi", at: "" }, roster)).toMatchObject({ role: "" });
    expect(hallTurnShownOf({ who: "you", text: "yo", at: "" }, roster)).toMatchObject({ who: "you", name: "You", agent: null });
    expect(hallTurnShownOf({ who: "landed", text: "ship it", at: "" }, roster)).toMatchObject({ who: "landed", name: "Landed on", text: "ship it" });
  });

  it("drops what the room last landed on onto the ideas list, else the topic", () => {
    const topic = { id: "t", title: "Kites", startedAt: "" };
    expect(ideaTextOf({ topic, turns: [{ who: "landed", text: "one" }, { who: "you", text: "x" }, { who: "landed", text: "two" }] })).toBe("two");
    expect(ideaTextOf({ topic, turns: [{ who: "you", text: "x" }] })).toBe("Kites");
  });

  it("walks each crew member out of their door, along the lane and down into the hall, then the walk is over", () => {
    const cottages = [
      { name: "hexx", colour: "sunset", doorstep: { x: 32, y: 249 } },
      { name: "neo", colour: "lime", doorstep: { x: 250, y: 249 } },
    ];
    expect(hallWalkersAt(cottages, 0)).toEqual([]);
    const early = hallWalkersAt(cottages, 100);
    expect(early).toHaveLength(1);
    expect(early[0]).toMatchObject({ name: "hexx", facing: "down", at: { x: 32 } });
    const onTheLane = hallWalkersAt(cottages, 2000);
    expect(onTheLane.map((walker: { facing: string }) => walker.facing)).toEqual(["right", "left"]);
    expect(onTheLane.every((walker: { at: { y: number } }) => walker.at.y === 254)).toBe(true);
    expect(hallWalkersAt(cottages, 60000)).toEqual([]);
  });

  it("stands the hall on Main Street with its HALL board, inside the area a click reaches", () => {
    const surface = createSurface();
    hallDrawable({ engine: { fillRect, setPixel, palette } }).draw(surface);
    expect(colourAt(surface, HALL_AREA.x + 22, HALL_AREA.y)).toBe("ink");
    expect(colourAt(surface, HALL_AREA.x + 22, HALL_AREA.y + HALL_AREA.height - 1)).toBe("stone");
    expect(colourAt(surface, HALL_AREA.x - 2, HALL_AREA.y + 20)).toBeNull();
  });
});
