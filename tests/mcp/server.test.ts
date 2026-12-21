import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { HUB_DATABASE_PATH_VARIABLE, HUB_FROZEN_AT_VARIABLE, type RealFeed } from "../../lib/hub";
import { openRequestsFrom } from "../../lib/feed";
import { lookAtRealFeeds, villageNow } from "../../lib/hub";
import { openHubStore, type HubStore } from "../../lib/store";
import { answerLine } from "../../mcp/json-rpc";
import { HUB_TOOLS, type HubTools, type ToolStore } from "../../mcp/tools";
import { keepTheNetworkOff } from "../hub/network-off";
import { feedLine } from "../feed/lines";

keepTheNetworkOff();

const run = promisify(execFile);
const REPO = join(import.meta.dirname, "..", "..");
const NOW = new Date("2026-10-05T09:10:00Z");
const HOUSE = "boxcutter";

const temporaryFolders: string[] = [];

function temporaryDatabasePath(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-mcp-"));
  temporaryFolders.push(folder);
  return join(folder, "hub.sqlite");
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const readableFeed = (project: string): RealFeed => ({
  project,
  read: () => ({}) as ReturnType<RealFeed["read"]>,
});

type TestHub = { hub: HubTools; databasePath: string };

/** The tools on a fresh record, with only what a tool is allowed to touch handed over. */
function hubOn(realFeeds: readonly RealFeed[] = []): TestHub {
  const databasePath = temporaryDatabasePath();
  const hub: HubTools = {
    openStore: (): ToolStore => {
      const store = openHubStore(databasePath);
      return {
        readLines: store.readLines,
        readSeenResults: store.readSeenResults,
        addLines: store.addLines,
        close: store.close,
      };
    },
    now: () => NOW,
    realFeeds: () => realFeeds,
    plans: () => ({ plansFolder: null, hubFolder: dirname(databasePath) }),
    crewNames: () => ["hexx", "mello"],
  };
  return { hub, databasePath };
}

function call(hub: HubTools, name: string, input: Record<string, unknown> = {}) {
  const reply = answerLine(
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }),
    HUB_TOOLS,
    hub,
  );
  if (reply === null || !("result" in reply)) throw new Error(`The tool call failed: ${JSON.stringify(reply)}`);
  const result = reply.result as { content: { text: string }[]; isError: boolean };
  return { text: result.content[0].text, refused: result.isError };
}

function withRecord<T>(databasePath: string, use: (store: HubStore) => T): T {
  const store = openHubStore(databasePath);
  try {
    return use(store);
  } finally {
    store.close();
  }
}

describe("the MCP server from the shell", () => {
  it("lists exactly seven tools: the houses, what waits for the owner, report, crew, and the plan tools", async () => {
    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ];
    const child = run("npm", ["run", "--silent", "mcp"], {
      cwd: REPO,
      env: { ...process.env, [HUB_DATABASE_PATH_VARIABLE]: temporaryDatabasePath(), [HUB_FROZEN_AT_VARIABLE]: NOW.toISOString() },
    });
    child.child.stdin?.end(messages.map((message) => JSON.stringify(message)).join("\n") + "\n");
    const { stdout } = await child;

    const replies = stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(replies).toHaveLength(2);
    expect(replies[0].result.serverInfo.name).toBe("agent-hub");
    expect(replies[1].result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "village_houses",
      "waiting_for_owner",
      "report",
      "crew",
      "crew_notes",
      "board",
      "steps",
      "tick",
    ]);
  });
});

describe("report", () => {
  it("H8: a bad report is refused with the checker's plain reason, and nothing is stored", () => {
    const { hub, databasePath } = hubOn();
    const empty = call(hub, "report", { project: HOUSE, what: "" });
    const spacedStep = call(hub, "report", { project: HOUSE, what: "Tidied up", step: "two words" });

    expect(empty.refused).toBe(true);
    expect(empty.text).toMatch(/^The report wasn't added: /);
    expect(spacedStep.refused).toBe(true);
    expect(spacedStep.text).toContain("one short word with no spaces");
    expect(withRecord(databasePath, (store) => store.readLines())).toEqual([]);
  });

  it("refuses a report for a project with no house", () => {
    const { hub, databasePath } = hubOn();
    const answer = call(hub, "report", { project: "somewhere-else", what: "Did a thing" });

    expect(answer.refused).toBe(true);
    expect(answer.text).toContain('There is no house for "somewhere-else"');
    expect(withRecord(databasePath, (store) => store.readLines())).toEqual([]);
  });

  it("shows a reported line in the village on the next read", () => {
    const realFeeds = [readableFeed(HOUSE)];
    const { hub, databasePath } = hubOn(realFeeds);
    expect(call(hub, "report", { project: HOUSE, what: "Wired the server.", agent: "hexx" }).refused).toBe(false);
    expect(call(hub, "report", { project: HOUSE, what: "Checked the inbox." }).refused).toBe(false);

    const village = withRecord(databasePath, (store) =>
      villageNow({ store, now: NOW, realFeeds: lookAtRealFeeds(realFeeds) }),
    );
    const latestOf = (project: string) =>
      village.projects.find((house) => house.project === project)?.agents.map((agent) => agent.latest);
    expect(latestOf(HOUSE)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ agent: "hexx", what: "Wired the server.", demo: false }),
      ]),
    );
    expect(call(hub, "village_houses").text).toContain("hexx working on report: Wired the server.");
    expect(withRecord(databasePath, (store) => store.readLines()).find((stored) => stored.line.what === "Checked the inbox.")?.line.agent).toBe("system");
  });

  it("refuses a report from a name that isn't on the crew, and stores nothing", () => {
    const { hub, databasePath } = hubOn([readableFeed(HOUSE)]);
    const ghost = call(hub, "report", { project: HOUSE, what: "Did a thing.", agent: "claude" });
    expect(ghost.refused).toBe(true);
    expect(ghost.text).toContain("isn't on the crew");
    expect(withRecord(databasePath, (store) => store.readLines())).toHaveLength(0);
  });
});

describe("H1: no tool can decide", () => {
  it("offers no tool named for approving, rejecting or deciding", () => {
    for (const tool of HUB_TOOLS) expect(tool.name).not.toMatch(/approve|reject|decid|choose|answer/i);
  });

  it("writes no decision and closes no waiting request, whatever it is asked", () => {
    const { databasePath } = hubOn();
    const ask = feedLine({ at: "00:00", status: "needs_human", project: HOUSE, request: "JOB-7", id: "ask-1" });
    withRecord(databasePath, (store) => store.addLines([ask]));

    // Handed the whole store this time, with every way of writing a decision rigged to tell on itself.
    const decisionWrites: string[] = [];
    const hub: HubTools = {
      openStore: () => {
        const store = openHubStore(databasePath);
        return {
          ...store,
          readLines: store.readLines,
          readSeenResults: store.readSeenResults,
          addLines: store.addLines,
          close: store.close,
          recordDecision: () => void decisionWrites.push("recordDecision") as never,
          recordDoorAnswer: () => void decisionWrites.push("recordDoorAnswer") as never,
        } as ToolStore;
      },
      now: () => NOW,
      realFeeds: () => [],
      plans: () => ({ plansFolder: null, hubFolder: dirname(databasePath) }),
    };

    const attempts: Record<string, unknown>[] = [
      { project: HOUSE, what: "Approved it", request: "JOB-7", refers_to: "ask-1" },
      { project: HOUSE, what: "Approved it", request: "JOB-7", choices: [{ id: "approve", label: "Approve" }] },
      { project: HOUSE, what: "Approved it", request: "JOB-7", decision: "approve" },
      { project: HOUSE, what: "Asking again", request: "JOB-7", status: "needs_human" },
      { project: HOUSE, what: "Closed it", request: "JOB-7", status: "done" },
      { project: HOUSE, what: "Gave up", request: "JOB-7", status: "failed" },
      { project: HOUSE, what: "Stuck", request: "JOB-7", status: "blocked" },
    ];
    for (const attempt of attempts) expect(call(hub, "report", attempt).refused).toBe(true);
    for (const tool of HUB_TOOLS.filter((known) => known.name !== "report")) {
      call(hub, tool.name, { request: "JOB-7", choice: "approve" });
    }

    expect(decisionWrites).toEqual([]);
    withRecord(databasePath, (store) => {
      expect(store.readDecisions()).toEqual([]);
      expect(store.readLines().map((stored) => stored.line.id)).toEqual(["ask-1"]);
      expect(openRequestsFrom(store.readLines().map((stored) => stored.line)).map((line) => line.id)).toEqual(["ask-1"]);
    });
    expect(call(hub, "waiting_for_owner").text).toContain("Only the owner decides these");
  });
});
