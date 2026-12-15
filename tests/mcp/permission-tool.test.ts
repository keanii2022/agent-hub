import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { answerLine } from "../../mcp/json-rpc";
import { NO_ANSWER_WORDS, NOT_UNDERSTOOD_WORDS, OWNER_SAID_NO_WORDS, UNATTENDED_WORDS, permissionTool } from "../../mcp/permission-tool";
import type { HubTools } from "../../mcp/tools";
import { CHAT_APPROVALS_VARIABLE, answerApproval, chatApprovalsPlaceFrom, approvalsOf, type ApprovalRequest, type ChatApprovalsPlace } from "../../scripts/hub/chat-approvals";
import { keepTheNetworkOff } from "../hub/network-off";

keepTheNetworkOff();

const run = promisify(execFile);
const REPO = join(import.meta.dirname, "..", "..");
const PROJECT = "kite-shop";
const RUN = "run-1";

const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function chatPlace(): ChatApprovalsPlace {
  const chatsFolder = mkdtempSync(join(tmpdir(), "agent-hub-approvals-"));
  temporaryFolders.push(chatsFolder);
  return { chatsFolder, project: PROJECT, runId: RUN, agent: "jig" };
}

let made = 0;

/** A hub with only what the permission tool may use, and a clock the test sets. */
function hubFor(place: ChatApprovalsPlace | null, timeoutMs = 5_000): HubTools {
  return {
    openStore: () => {
      throw new Error("The permission tool never opens the record.");
    },
    now: () => new Date("2026-12-10T09:00:00Z"),
    realFeeds: () => [],
    plans: () => ({ plansFolder: null, hubFolder: REPO }),
    chatApprovals: () =>
      place === null ? null : { place, timeoutMs, checkEveryMs: 10, makeId: () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`, now: () => new Date() },
  };
}

async function askThroughTheServer(hub: HubTools, input: Record<string, unknown>) {
  const reply = await answerLine(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "permission_prompt", arguments: input } }), [permissionTool], hub);
  if (reply === null || !("result" in reply)) throw new Error(`The call failed: ${JSON.stringify(reply)}`);
  const result = reply.result as { content: { type: string; text: string }[]; isError: boolean };
  return { result, decision: JSON.parse(result.content[0].text) as Record<string, unknown> };
}

async function waitingRequest(place: ChatApprovalsPlace): Promise<ApprovalRequest> {
  for (let tries = 0; tries < 200; tries += 1) {
    const [request] = approvalsOf(place.chatsFolder, place.project);
    if (request !== undefined) return request;
    await wait(10);
  }
  throw new Error("No request was written.");
}

const READ_PLAN = { tool_name: "Read", input: { file_path: "/p/kite-shop/PLAN.md" }, tool_use_id: "toolu_1" };

describe("the permission tool", () => {
  it("writes the request for the owner and, on their Allow, answers allow with the input unchanged", async () => {
    const place = chatPlace();
    const asking = askThroughTheServer(hubFor(place), READ_PLAN);
    const request = await waitingRequest(place);
    expect(request).toMatchObject({ runId: RUN, agent: "jig", tool: "Read", input: READ_PLAN.input });
    expect(request.answer).toBeUndefined();

    expect(answerApproval(place.chatsFolder, PROJECT, request.id, "allow", RUN)).toEqual({ answered: true });
    const { result, decision } = await asking;
    expect(result).toMatchObject({ isError: false, content: [{ type: "text" }] });
    expect(decision).toEqual({ behavior: "allow", updatedInput: READ_PLAN.input });
    expect(approvalsOf(place.chatsFolder, PROJECT)).toEqual([]);
  });

  it("on the owner's Deny, answers deny with a message the agent reads", async () => {
    const place = chatPlace();
    const asking = askThroughTheServer(hubFor(place), READ_PLAN);
    const request = await waitingRequest(place);
    answerApproval(place.chatsFolder, PROJECT, request.id, "deny", RUN);
    expect((await asking).decision).toEqual({ behavior: "deny", message: OWNER_SAID_NO_WORDS });
  });

  it("denies when nobody answers in time, and never allows by itself", async () => {
    const place = chatPlace();
    const { decision } = await askThroughTheServer(hubFor(place, 150), READ_PLAN);
    expect(decision).toEqual({ behavior: "deny", message: NO_ANSWER_WORDS });
    expect(approvalsOf(place.chatsFolder, PROJECT)).toEqual([]);
  });

  it("an answer for another reply, or a choice that isn't allow or deny, changes nothing", async () => {
    const place = chatPlace();
    const asking = askThroughTheServer(hubFor(place, 300), READ_PLAN);
    const request = await waitingRequest(place);
    expect(answerApproval(place.chatsFolder, PROJECT, request.id, "allow", "another-run")).toMatchObject({ answered: false });
    expect(answerApproval(place.chatsFolder, PROJECT, request.id, "always", RUN)).toMatchObject({ answered: false });
    expect((await asking).decision).toEqual({ behavior: "deny", message: NO_ANSWER_WORDS });
  });

  it("lets an edit inside the house's own folder through without asking, since Claude Code still asks under a dot-ended home folder", async () => {
    const house = mkdtempSync(join(tmpdir(), "agent-hub-house."));
    temporaryFolders.push(house);
    const place = { ...chatPlace(), folders: { write: [house], read: [] }, unattended: true };
    const edit = { tool_name: "Write", input: { file_path: join(house, "lib", "rules.ts"), content: "x" } };
    expect((await askThroughTheServer(hubFor(place), edit)).decision).toEqual({ behavior: "allow", updatedInput: edit.input });
    for (const outside of [join(tmpdir(), "elsewhere.ts"), join(house, ".env"), join(house, ".git", "config")]) {
      expect((await askThroughTheServer(hubFor(place), { tool_name: "Write", input: { file_path: outside, content: "x" } })).decision).toEqual({ behavior: "deny", message: UNATTENDED_WORDS });
    }
    expect((await askThroughTheServer(hubFor(place), { tool_name: "Bash", input: { command: "rm -rf lib" } })).decision).toEqual({ behavior: "deny", message: UNATTENDED_WORDS });
    expect((await askThroughTheServer(hubFor(place), { tool_name: "Bash", input: { command: "ls" } })).decision).toEqual({ behavior: "allow", updatedInput: { command: "ls" } });
    expect(chatApprovalsPlaceFrom(JSON.stringify(place))?.folders).toEqual(place.folders);
    expect(chatApprovalsPlaceFrom(JSON.stringify({ ...place, folders: { write: [1], read: [] } }))?.folders).toBeUndefined();
    expect(approvalsOf(place.chatsFolder, PROJECT)).toEqual([]);
  });

  it("denies a request it can't read, and refuses outside a house chat", async () => {
    expect((await askThroughTheServer(hubFor(chatPlace()), { tool_name: "Read", input: "PLAN.md" })).decision).toEqual({ behavior: "deny", message: NOT_UNDERSTOOD_WORDS });
    const outside = await answerLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "permission_prompt", arguments: READ_PLAN } }), [permissionTool], hubFor(null));
    expect(outside).toMatchObject({ result: { isError: true } });
  });
});

describe("the MCP server started by a house chat", () => {
  it("offers only the permission tool, and its request waits for the owner", async () => {
    const place = chatPlace();
    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "permission_prompt", arguments: READ_PLAN } },
    ];
    const server = run("npm", ["run", "--silent", "mcp"], { cwd: REPO, env: { ...process.env, [CHAT_APPROVALS_VARIABLE]: JSON.stringify(place) } });
    server.child.stdin?.write(messages.map((message) => JSON.stringify(message)).join("\n") + "\n");
    const request = await waitingRequest(place);
    let printed = "";
    const answered = new Promise<void>((resolve) =>
      server.child.stdout?.on("data", (chunk: Buffer) => {
        printed += chunk.toString();
        if (printed.includes('"id":3')) resolve();
      }),
    );
    answerApproval(place.chatsFolder, PROJECT, request.id, "allow", RUN);
    await answered;
    server.child.stdin?.end();
    const replies = (await server).stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(replies.find((reply) => reply.id === 2).result.tools.map((tool: { name: string }) => tool.name)).toEqual(["permission_prompt"]);
    expect(JSON.parse(replies.find((reply) => reply.id === 3).result.content[0].text)).toEqual({ behavior: "allow", updatedInput: READ_PLAN.input });
  });
});
