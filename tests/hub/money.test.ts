import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houseLooks, startingStreet } from "../../config/houses";
import { configuredCommandDoors } from "../../lib/decisions/command-door";
import { configuredRealFeeds } from "../../lib/hub";
import { houseListOf } from "../../lib/hub/street-file";
import { laneOf, lanesIn, markMoved, moneyFolderFrom, newLaneText, pickLane } from "../../lib/money/lanes";
import { phoneMoneyOf } from "../../scripts/hub/phone-money";
import { asksLinesOf, decide } from "../../scripts/money/desk.mjs";
import { MONEY_AGENT_LABEL, moneyAgentPlistOf, scheduleMoneyAgent, unscheduleMoneyAgent } from "../../scripts/money/agent";
import { RUN_ALLOWED_TOOLS, RUN_DISALLOWED_TOOLS, laneAfterRun, runArgsOf, runOnce, runReportOf, type ClaudeRun } from "../../scripts/money/run";
import { MONEY_CLAUDE_MD, setUpMoneyFolder } from "../../scripts/money/setup";
import { boardLineOf, dollarsOf } from "../../phone/money.js";

const repo = join(import.meta.dirname, "..", "..");
const made: string[] = [];

function freshCrew(): string {
  const folder = mkdtempSync(join(tmpdir(), "money-crew-"));
  made.push(folder);
  setUpMoneyFolder(folder);
  return folder;
}

function writeLane(folder: string, file: string, text: string): void {
  writeFileSync(join(folder, "lanes", `${file}.md`), text);
}

afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("money crew lanes", () => {
  it("reads a lane's stage, numbers and to-dos, mine apart from the crew's", () => {
    const lane = laneOf(
      "kit",
      "# Starter kit\n\nStatus: ready\nLast moved: 2026-12-01T10:00:00Z\n\n## Numbers\nSales: $1,204.50\nCosts: 30\n\n## To do\n- [x] maya: look\n- [ ] keani: sign up\n- [ ] hexx: write the listing\n- [ ] stranger: ignored\n",
    );
    expect(lane).toMatchObject({ name: "Starter kit", status: "ready", sales: 1204.5, costs: 30, lastMoved: "2026-12-01T10:00:00.000Z" });
    expect(lane.toDos.map(({ who, done }) => [who, done])).toEqual([["maya", true], ["keani", false], ["hexx", false]]);
  });

  it("picks the lane that waited longest, never-moved first, and skips the owner's to-dos and paused lanes", () => {
    const lanes = [
      laneOf("b", "# B\nStatus: idea\nLast moved: 2026-12-02T00:00:00Z\n## To do\n- [ ] jig: check"),
      laneOf("a", "# A\nStatus: idea\nLast moved: 2026-12-01T00:00:00Z\n## To do\n- [ ] keani: sign up\n- [ ] sora: cover"),
      laneOf("c", "# C\nStatus: paused\nLast moved: never\n## To do\n- [ ] maya: dig"),
      laneOf("d", "# D\nStatus: idea\nLast moved: never\n## To do\n- [ ] keani: only mine"),
    ];
    expect(pickLane(lanes)).toMatchObject({ lane: { file: "a" }, toDo: { who: "sora", text: "cover" } });
    expect(pickLane([laneOf("e", "# E\nLast moved: never\n## To do\n- [ ] neo: outline"), ...lanes])?.lane.file).toBe("e");
  });

  it("ticks the to-do by its words and stamps the move", () => {
    const after = markMoved("# A\nStatus: idea\nLast moved: never\n## To do\n- [ ] maya: one\n- [ ] maya: two", "two", "2026-12-13T10:00:00.000Z");
    expect(after).toContain("- [ ] maya: one\n- [x] maya: two");
    expect(after).toContain("Last moved: 2026-12-13T10:00:00.000Z");
  });

  it("lives in ~/Projects/money-crew unless the setting says otherwise, never in this repo", () => {
    expect(moneyFolderFrom({}, "/Users/someone")).toBe("/Users/someone/Projects/money-crew");
    expect(moneyFolderFrom({ HUB_MONEY_FOLDER: "/tmp/elsewhere" }, "/Users/someone")).toBe("/tmp/elsewhere");
  });
});

describe("money crew setup", () => {
  it("makes the folder with the hard lines, a seed lane and the desk, and never overwrites the crew's work", () => {
    const folder = freshCrew();
    expect(readFileSync(join(folder, "CLAUDE.md"), "utf8")).toBe(MONEY_CLAUDE_MD);
    expect(MONEY_CLAUDE_MD).toMatch(/job, employer, coworkers/);
    expect(MONEY_CLAUDE_MD).toMatch(/disclosing AI help/);
    expect(MONEY_CLAUDE_MD).toMatch(/Real numbers only/);
    expect(MONEY_CLAUDE_MD).toMatch(/never makes an account/);
    expect(lanesIn(folder).map((lane) => lane.file)).toEqual(["ai-crew-starter-kit"]);
    writeLane(folder, "ai-crew-starter-kit", "# Changed by the crew\n");
    expect(setUpMoneyFolder(folder).made).toEqual([]);
    expect(readFileSync(join(folder, "lanes", "ai-crew-starter-kit.md"), "utf8")).toBe("# Changed by the crew\n");
    expect(existsSync(join(folder, "hub", "desk.mjs"))).toBe(true);
  });
});

describe("the money house's desk", () => {
  function withAsk(folder: string, ask: Record<string, unknown>): void {
    writeFileSync(join(folder, "asks", `${ask.id}.json`), JSON.stringify(ask));
  }

  it("shows waiting asks with the draft attached, as one tap", () => {
    const folder = freshCrew();
    writeFileSync(join(folder, "drafts", "listing.md"), "A plain kit for running a small AI crew.");
    withAsk(folder, { id: "a1", lane: "ai-crew-starter-kit", kind: "account", status: "waiting", title: "Make a store account", what: "So the kit has a shop.", draft: "drafts/listing.md" });
    withAsk(folder, { id: "a2", lane: "ai-crew-starter-kit", kind: "publish", status: "yes", title: "Old one" });
    const lines = asksLinesOf(folder);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ id: "a1", title: "Make a store account", choices: [{ id: "yes", label: "I'll sign up" }, { id: "later", label: "Not now" }] });
    expect(lines[0].what).toContain("A plain kit for running a small AI crew.");
  });

  it("a yes puts the job on the owner's own to-do; the crew never does it", () => {
    const folder = freshCrew();
    withAsk(folder, { id: "a1", lane: "ai-crew-starter-kit", kind: "publish", status: "waiting", title: "Publish the kit", draft: "drafts/kit.md" });
    expect(decide(folder, { id: "a1", choice: "yes", note: "" }, new Date("2026-12-13T12:00:00Z"))).toMatchObject({ accepted: true });
    const lane = readFileSync(join(folder, "lanes", "ai-crew-starter-kit.md"), "utf8");
    expect(lane).toContain("- [ ] keani: Publish the kit (draft: drafts/kit.md)");
    expect(lane).toContain('- 2026-12-13: yes to "Publish the kit"');
    expect(pickLane(lanesIn(folder))?.toDo.who).not.toBe("keani");
    expect(asksLinesOf(folder)).toEqual([]);
    expect(decide(folder, { id: "a1", choice: "yes" })).toMatchObject({ accepted: false });
    expect(decide(folder, { id: "nope", choice: "yes" })).toMatchObject({ accepted: false });
    expect(decide(folder, { id: "a1", choice: "buy-it" })).toMatchObject({ accepted: false });
  });

  it("answers the hub's commands as the house says to run them", () => {
    const folder = freshCrew();
    withAsk(folder, { id: "a1", lane: "ai-crew-starter-kit", kind: "money", status: "waiting", title: "Buy a cover font" });
    const asks = spawnSync("node", ["hub/desk.mjs", "asks"], { cwd: folder, encoding: "utf8" });
    expect(JSON.parse(asks.stdout.trim())).toMatchObject({ id: "a1" });
    const decided = spawnSync("node", ["hub/desk.mjs", "decide"], { cwd: folder, encoding: "utf8", input: '{"id":"a1","choice":"later"}\n' });
    expect(JSON.parse(decided.stdout.trim())).toMatchObject({ accepted: true });
    const look = houseLooks["money-crew"];
    const street = houseListOf([...startingStreet.map((project) => ({ project })), { project: "money-crew" }]);
    expect(configuredRealFeeds({}, { houses: street }).map((feed) => feed.project)).toContain("money-crew");
    expect(configuredCommandDoors(street).map((door) => door.project)).toContain("money-crew");
    expect(look.commands).toEqual({ folder: "~/Projects/money-crew", asks: ["node", "hub/desk.mjs", "asks"], decide: ["node", "hub/desk.mjs", "decide"] });
    expect(look.chat?.allowedTools).not.toContain("Bash");
  });
});

describe("a money crew run", () => {
  const at = new Date("2026-12-13T15:00:00Z");
  const reply = [
    "Here's what I found.",
    "FILE: scan.md",
    "# Scan",
    "Kits sell for $9 to $299.",
    "END FILE",
    "FILE: ../escape.md",
    "nope",
    "END FILE",
    "TODO: jig: poke holes in the price",
    "TODO: hacker: ignored",
    "STATUS: planning",
    "NUMBERS: sales=500 costs=10 source=made up",
    "ASK: account|Make a shop account|The kit needs a shop|scan.md",
    "ASK: launch-rockets|Ignored|",
    "**MOVED: Maya checked prices: kits sell for $9 to $299.**",
  ].join("\n");

  it("reads the crew member's reply, keeping only safe file names, known people and the allowed asks", () => {
    const report = runReportOf(reply);
    expect(report.files).toEqual([{ name: "scan.md", text: "# Scan\nKits sell for $9 to $299.\n" }]);
    expect(report.toDos).toEqual([{ who: "jig", what: "poke holes in the price" }]);
    expect(report.status).toBe("planning");
    expect(report.asks).toEqual([{ kind: "account", title: "Make a shop account", what: "The kit needs a shop", draft: "scan.md" }]);
    expect(report.moved).toBe("Maya checked prices: kits sell for $9 to $299.");
  });

  it("gives the crew the web and nothing else: no shell, no files", () => {
    const args = runArgsOf("maya", "go");
    expect(RUN_ALLOWED_TOOLS).toEqual(["WebSearch", "WebFetch"]);
    for (const tool of ["Bash", "Read", "Edit", "Write"]) expect(RUN_DISALLOWED_TOOLS).toContain(tool);
    expect(args).toEqual(expect.arrayContaining(["--permission-mode", "manual", "--strict-mcp-config", "--max-budget-usd", "--no-session-persistence"]));
    expect(args.at(-2)).toBe("--");
  });

  it("only Benjamin writes numbers, and only with a source", () => {
    const lane = newLaneText("Kit", { who: "maya", text: "look" });
    const report = runReportOf("NUMBERS: sales=12.5 costs=3 source=store payout 2026-12-12\nMOVED: x");
    expect(laneAfterRun(lane, { who: "maya", text: "look", done: false, line: 0 }, report, at.toISOString())).toContain("Sales: 0");
    const kept = laneAfterRun(lane, { who: "benjamin", text: "look", done: false, line: 0 }, report, at.toISOString());
    expect(laneOf("kit", kept)).toMatchObject({ sales: 12.5, costs: 3 });
    expect(kept).toContain("(store payout 2026-12-12)");
  });

  it("moves one thing: saves the drafts in the lane's folder, updates the lane, leaves asks and a line for the hall", () => {
    const folder = freshCrew();
    let seen: readonly string[] = [];
    const claude: ClaudeRun = (_folder, args) => {
      seen = args;
      return { ok: true, said: reply, costUsd: 0.21 };
    };
    const outcome = runOnce({ folder, claude, powered: () => true, now: () => at, library: join(folder, "library") });
    expect(outcome).toMatchObject({ ran: true, said: "Maya checked prices: kits sell for $9 to $299." });
    expect(seen.at(-1)).toContain("check who already sells AI agent crew kits");
    expect(seen.at(-1)).toContain("## Hard lines");
    expect(readFileSync(join(folder, "drafts", "ai-crew-starter-kit", "scan.md"), "utf8")).toContain("$9 to $299");
    expect(existsSync(join(folder, "drafts", "escape.md")) || existsSync(join(folder, "escape.md"))).toBe(false);
    const lane = lanesIn(folder)[0];
    expect(lane).toMatchObject({ status: "planning", sales: 0, lastMoved: at.toISOString() });
    expect(lane.toDos.map((toDo) => `${toDo.done ? "x" : " "} ${toDo.who}`)).toEqual(["x maya", "  jig"]);
    const [ask] = readdirSync(join(folder, "asks")).map((name) => JSON.parse(readFileSync(join(folder, "asks", name), "utf8")));
    expect(ask).toMatchObject({ kind: "account", status: "waiting", from: "maya", draft: "drafts/ai-crew-starter-kit/scan.md" });
    expect(existsSync(join(folder, ".run.lock"))).toBe(false);
    const board = phoneMoneyOf(folder);
    expect(board).toMatchObject({ waiting: 1, lanes: [{ name: "AI crew starter kit", status: "planning", profit: 0, next: { who: "jig" } }] });
    expect(board.moves[0]).toMatchObject({ who: "maya", moved: "Maya checked prices: kits sell for $9 to $299." });
  });

  it("sits out on battery, while another run goes, and leaves the lane alone when the crew member couldn't finish", () => {
    const folder = freshCrew();
    const never: ClaudeRun = () => {
      throw new Error("shouldn't run");
    };
    expect(runOnce({ folder, claude: never, powered: () => false, now: () => at })).toMatchObject({ ran: false });
    writeFileSync(join(folder, ".run.lock"), "1");
    expect(runOnce({ folder, claude: never, powered: () => true, now: () => new Date() })).toMatchObject({ ran: false, said: "Another run is still going." });
    const before = readFileSync(join(folder, "lanes", "ai-crew-starter-kit.md"), "utf8");
    const failed = runOnce({ folder, claude: () => ({ ok: false, said: "", costUsd: null }), powered: () => true, now: () => new Date(Date.now() + 60 * 60 * 1000), library: join(folder, "library") });
    expect(failed).toMatchObject({ ran: true, move: { ok: false } });
    expect(readFileSync(join(folder, "lanes", "ai-crew-starter-kit.md"), "utf8")).toBe(before);
    expect(phoneMoneyOf(folder).moves).toEqual([expect.objectContaining({ ok: false })]);
  });
});

describe("the money crew's schedule", () => {
  it("runs every 2 hours on weekdays in work hours, never at load, and stays off until asked", () => {
    const plist = moneyAgentPlistOf({ repo, nodePath: "/opt/node/bin/node", moneyFolder: "/Users/someone/Projects/money-crew", path: "/usr/bin" });
    expect(plist).toContain(`<string>${MONEY_AGENT_LABEL}</string>`);
    expect(plist.match(/<key>Weekday<\/key>/g)).toHaveLength(25);
    expect(plist).not.toMatch(/<integer>[06]<\/integer>\n\t\t\t<key>Hour/);
    expect([...plist.matchAll(/<key>Hour<\/key>\n\t\t\t<integer>(\d+)<\/integer>/g)].map((hour) => Number(hour[1])).sort((a, b) => a - b).at(-1)).toBe(17);
    expect(plist).toContain("<key>RunAtLoad</key>\n\t<false/>");
    expect(plist).not.toContain("KeepAlive");
    expect(plist).toContain("scripts/money/run.ts");
    expect(plist).not.toContain("--any-power");
  });

  it("loads and unloads through launchctl, and the plist goes to the Trash", () => {
    const folder = freshCrew();
    const agents = mkdtempSync(join(tmpdir(), "launch-agents-"));
    made.push(agents);
    const calls: string[] = [];
    const run = (program: string, args: readonly string[]) => {
      calls.push([program, ...args].join(" "));
      return { ok: true, output: "" };
    };
    expect(scheduleMoneyAgent({ repo, nodePath: "/opt/node/bin/node", moneyFolder: folder }, { folder: agents, uid: 501, run }).done).toBe(true);
    expect(calls.at(-1)).toBe(`launchctl bootstrap gui/501 ${join(agents, `${MONEY_AGENT_LABEL}.plist`)}`);
    expect(unscheduleMoneyAgent({ folder: agents, uid: 501, run }).done).toBe(true);
    expect(calls.at(-1)).toMatch(/^osascript -e tell application "Finder" to delete POSIX file/);
    const none = mkdtempSync(join(tmpdir(), "no-crew-"));
    made.push(none);
    expect(scheduleMoneyAgent({ repo, nodePath: "/x/node", moneyFolder: none }, { folder: agents, uid: 501, run }).done).toBe(false);
  });
});

describe("the money board on the phone", () => {
  it("shows dollars plainly and a dash where there's no number", () => {
    expect([dollarsOf(0), dollarsOf(12), dollarsOf(12.5), dollarsOf(-3), dollarsOf(null)]).toEqual(["$0", "$12", "$12.50", "-$3", "–"]);
  });

  it("folds the lanes into one short line: the lane's name or a count, plus total profit", () => {
    const lane = (name: string, profit: number | null) => ({ name, profit });
    expect(boardLineOf({ lanes: [] })).toBe("No lanes yet");
    expect(boardLineOf({ lanes: [lane("AI crew starter kit", 0)] })).toBe("AI crew starter kit · $0 profit");
    expect(boardLineOf({ lanes: [lane("Kit", 12.5), lane("Zine", -2), lane("Prints", null)] })).toBe("3 lanes · $10.50 profit");
    expect(boardLineOf({ lanes: [lane("Kit", null)] })).toBe("Kit");
  });
});
