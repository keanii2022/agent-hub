import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { defaultChatRule } from "../../config/houses";
import {
  DENIED_WORDS,
  STOPPED_WORDS,
  answerHouseApproval,
  approvalWordsOf,
  carryingChatLauncher,
  chatEnvironment,
  agentSessionsOf,
  chatOfHouse,
  claudeArgsFor,
  fullViewScript,
  houseThreadOf,
  mcpConfigFor,
  THREAD_TURNS_AT_MOST,
  liveReplyOf,
  openFullView,
  sendToHouse,
  sessionFileOf,
  sessionIdOf,
  stopHouseChat,
  turnsOfSession,
  type ChatDesk,
  type ChatNow,
} from "../../scripts/hub/talk-to-house";
import { houseListOf } from "../../lib/hub/street-file";
import type { StreetHouse } from "../../lib/village/houses/street";
import { writeInventedCrew } from "./crew-fixture";
import { OWNER_SAID_NO_WORDS } from "../../mcp/permission-tool";
import { approvalsOf } from "../../scripts/hub/chat-approvals";

const FAKE_CLAUDE = join(import.meta.dirname, "fake-claude.mjs");
const REPO = join(import.meta.dirname, "..", "..");
const run = promisify(execFile);
const PROJECT = "kite-shop";
const SESSION = "11111111-2222-4333-8444-555555555555";

const temporaryFolders: string[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-chat-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Place = { desk: ChatDesk; projectFolder: string; claudeHome: string; calls(): { args: string[]; cwd: string; apiKey: string | null }[] };

const HEXX = { who: "agent", agent: "hexx", label: "Hexx · builder" } as const;

/**
 * A street with one invented project, a fake `claude` first on PATH, Claude
 * Code's folder in the test's own place with an invented crew.
 */
function placeWithFakeClaude(street?: (folder: string) => StreetHouse[]): Place {
  const root = temporaryFolder();
  const projectFolder = join(root, "Projects", PROJECT);
  const claudeHome = join(root, "claude-home");
  const bin = join(root, "bin");
  for (const folder of [projectFolder, claudeHome, bin]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(bin, "claude"), `#!${process.execPath}\nimport(${JSON.stringify(FAKE_CLAUDE)});\n`);
  chmodSync(join(bin, "claude"), 0o755);
  writeInventedCrew(claudeHome);
  const picked = street ? street(projectFolder) : [{ project: PROJECT, folder: projectFolder }];
  return {
    desk: {
      street: picked,
      houses: houseListOf(picked),
      chatsFolder: join(root, "data", "chats"),
      claudeHome,
      environment: {
        PATH: `${bin}:${process.env.PATH}`,
        HOME: root,
        CLAUDE_CONFIG_DIR: claudeHome,
        ANTHROPIC_API_KEY: "invented-key-for-the-test",
        HUB_DATABASE_PATH: join(root, "data", "hub.sqlite"),
      },
      launch: carryingChatLauncher,
      now: new Date("2026-12-10T09:00:00Z"),
    },
    projectFolder,
    claudeHome,
    calls: () =>
      readFileSync(join(claudeHome, "fake-calls.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
  };
}

async function untilAnswered(desk: ChatDesk): Promise<ChatNow> {
  for (let tries = 0; tries < 200; tries += 1) {
    const now = chatOfHouse(desk, PROJECT);
    if (!now.running) return now;
    await wait(50);
  }
  throw new Error("The reply never ended.");
}

const CONTEXT = { mcpConfig: '{"mcpServers":{}}', houseThread: "Owner: hi" };

describe("the rule the crew runs under in a house", () => {
  it("allows reading and editing inside the folder only, read-only git and the tests, and refuses push, rm and the web", () => {
    expect(defaultChatRule.allowedTools).toEqual(expect.arrayContaining(["Read(./**)", "Edit(./**)", "Write(./**)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)"]));
    expect(defaultChatRule.allowedTools.filter((tool) => /^(Read|Edit|Write)\(/.test(tool)).every((tool) => tool.endsWith("(./**)"))).toBe(true);
    expect(defaultChatRule.allowedTools.some((tool) => /push|rm|curl|^Bash$|^Bash\(\*/.test(tool))).toBe(false);
    expect(defaultChatRule.disallowedTools).toEqual(expect.arrayContaining(["Bash(git push:*)", "Bash(rm:*)", "Bash(curl:*)", "WebFetch"]));
  });

  it("runs headless, streamed, as the agent, in the plain asking mode, and the message after \"--\" so it is never read as a flag", () => {
    const first = claudeArgsFor("-rf everything", "mello", SESSION, true, defaultChatRule, CONTEXT);
    expect(first.slice(0, 4)).toEqual(["claude", "-p", "--agent", "mello"]);
    expect(first).toEqual(expect.arrayContaining(["--output-format", "stream-json", "--verbose", "--include-partial-messages"]));
    expect(first.slice(first.indexOf("--permission-mode"), first.indexOf("--permission-mode") + 2)).toEqual(["--permission-mode", "manual"]);
    expect(first.slice(first.indexOf("--session-id"), first.indexOf("--session-id") + 2)).toEqual(["--session-id", SESSION]);
    expect(first.slice(-2)).toEqual(["--", "-rf everything"]);
    expect(first.slice(first.indexOf("--disallowedTools") + 1, -2)).toEqual([...defaultChatRule.disallowedTools]);
    const later = claudeArgsFor("hi", "mello", SESSION, false, defaultChatRule, { ...CONTEXT, houseThread: "" });
    expect(later).not.toContain("--append-system-prompt");
    expect(later).not.toContain("--session-id");
    expect(later.slice(later.indexOf("--resume"), later.indexOf("--resume") + 2)).toEqual(["--resume", SESSION]);
  });

  it("asks the owner through the hub's permission tool, and never loosens the asking", () => {
    const args = claudeArgsFor("hi", "jig", SESSION, true, defaultChatRule, CONTEXT);
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(after("--permission-prompt-tool")).toBe("mcp__agent-hub-chat__permission_prompt");
    expect(after("--mcp-config")).toBe(CONTEXT.mcpConfig);
    expect(after("--append-system-prompt")).toBe("Owner: hi");
    expect(args.filter((word) => /bypass|dontAsk|^auto$|dangerously|acceptEdits/i.test(word))).toEqual([]);
    expect(args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools"))).toEqual([...defaultChatRule.allowedTools]);
    expect(args.join(" ")).not.toContain("permission_prompt)");

    const config = JSON.parse(mcpConfigFor({ chatsFolder: "/c", project: "kite-shop", runId: "r", agent: "jig" }, "/hub"));
    expect(Object.keys(config.mcpServers)).toEqual(["agent-hub-chat"]);
    expect(config.mcpServers["agent-hub-chat"].args.slice(-1)).toEqual(["/hub/mcp/server.ts"]);
    expect(JSON.parse(config.mcpServers["agent-hub-chat"].env.HUB_CHAT_APPROVALS)).toEqual({ chatsFolder: "/c", project: "kite-shop", runId: "r", agent: "jig" });

    // The server runs inside the house's folder, so a relative chats folder must arrive whole.
    const relativeConfig = JSON.parse(mcpConfigFor({ chatsFolder: "data/chats", project: "kite-shop", runId: "r", agent: "jig" }, "/hub"));
    expect(JSON.parse(relativeConfig.mcpServers["agent-hub-chat"].env.HUB_CHAT_APPROVALS).chatsFolder).toBe(join(process.cwd(), "data/chats"));
  });

  it("passes on only a few settings, never an API key or the hub's own", () => {
    const kept = chatEnvironment({ PATH: "/usr/bin", HOME: "/h/someone", LANG: "en", ANTHROPIC_API_KEY: "invented-key", HUB_DATABASE_PATH: "/x" });
    expect(Object.keys(kept).sort()).toEqual(["HOME", "LANG", "PATH"]);
    expect(kept.PATH?.split(":")).toEqual(expect.arrayContaining(["/usr/bin", "/h/someone/.local/bin"]));
  });
});

describe("talking to a house's crew, with a fake claude", () => {
  it("streams a reply, keeps one session, and shows the history when asked again", async () => {
    const { desk, calls, projectFolder } = placeWithFakeClaude();
    expect(chatOfHouse(desk, PROJECT)).toEqual({ turns: [], running: false, working: null, note: null, answering: null, approvals: [] });

    expect(sendToHouse(desk, PROJECT, "hello there")).toMatchObject({ sent: true });
    expect(await untilAnswered(desk)).toEqual({
      turns: [
        { who: "you", text: "hello there" },
        { ...HEXX, text: "You said: hello there" },
      ],
      running: false,
      working: null,
      note: null,
      answering: null,
      approvals: [],
    });

    expect(sendToHouse(desk, PROJECT, "and again")).toMatchObject({ sent: true });
    const later = await untilAnswered(desk);
    expect(later.turns.map((turn) => turn.text)).toEqual(["hello there", "You said: hello there", "and again", "You said: and again"]);

    const [first, second] = calls();
    expect(first.cwd).toBe(realpathSync(projectFolder));
    expect(first.apiKey).toBeNull();
    expect(first.args.slice(0, 3)).toEqual(["-p", "--agent", "hexx"]);
    const sessionId = first.args[first.args.indexOf("--session-id") + 1];
    expect(second.args.slice(second.args.indexOf("--resume"), second.args.indexOf("--resume") + 2)).toEqual(["--resume", sessionId]);
    expect(sessionIdOf(desk.chatsFolder, PROJECT, "hexx")).toBe(sessionId);
  });

  it("gives each agent its own session in the house, and shows every reply signed, in the order it was said", async () => {
    const { desk, calls } = placeWithFakeClaude();
    for (const message of ["build the login page", "is this plan any good", "mello, review it", "hexx, and the footer"]) {
      expect(sendToHouse(desk, PROJECT, message)).toMatchObject({ sent: true });
      await untilAnswered(desk);
    }
    const { turns } = chatOfHouse(desk, PROJECT);
    expect(turns.map((turn) => (turn.who === "you" ? `You: ${turn.text}` : `${turn.label}: ${turn.text}`))).toEqual([
      "You: build the login page",
      "Hexx · builder: You said: build the login page",
      "You: is this plan any good",
      "Jig · skeptic: You said: is this plan any good",
      "You: mello, review it",
      "Mello · reviewer: You said: mello, review it",
      "You: hexx, and the footer",
      "Hexx · builder: You said: hexx, and the footer",
    ]);

    const sessions = agentSessionsOf(desk.chatsFolder, PROJECT);
    expect(Object.keys(sessions).sort()).toEqual(["hexx", "jig", "mello"]);
    expect(new Set(Object.values(sessions)).size).toBe(3);
    const agentAndSession = calls().map(({ args }) => [args[args.indexOf("--agent") + 1], args.includes("--resume") ? "resume" : "new", args[args.indexOf(args.includes("--resume") ? "--resume" : "--session-id") + 1]]);
    expect(agentAndSession).toEqual([
      ["hexx", "new", sessions.hexx],
      ["jig", "new", sessions.jig],
      ["mello", "new", sessions.mello],
      ["hexx", "resume", sessions.hexx],
    ]);
  });

  it("routes at once, with no model call: the send already says who is on it", async () => {
    const { desk, calls } = placeWithFakeClaude();
    expect(sendToHouse(desk, PROJECT, "hello there")).toEqual({ sent: true, answering: { agent: "hexx", display: "Hexx" } });
    expect(chatOfHouse(desk, PROJECT)).toMatchObject({ running: true, answering: { agent: "hexx", display: "Hexx" } });
    await untilAnswered(desk);
    expect(sendToHouse(desk, PROJECT, "C, try to break it")).toEqual({ sent: true, answering: { agent: "carmina", display: "C" } });
    await untilAnswered(desk);
    expect(calls().map(({ args }) => args.includes("--model"))).toEqual([false, false]);
  });

  it("gives every agent the house's recent shared thread, so the reviewer sees what the builder said", async () => {
    const { desk, calls } = placeWithFakeClaude();
    for (const message of ["build the login page", "mello, review it"]) {
      sendToHouse(desk, PROJECT, message);
      await untilAnswered(desk);
    }
    const [first, second] = calls().map(({ args }) => args);
    expect(first).not.toContain("--append-system-prompt");
    const thread = second[second.indexOf("--append-system-prompt") + 1];
    expect(thread.split("\n").slice(-2)).toEqual(["Owner: build the login page", "Hexx · builder: You said: build the login page"]);
    expect(second.slice(second.indexOf("--system-prompt-snapshot"), second.indexOf("--system-prompt-snapshot") + 2)).toEqual(["--system-prompt-snapshot", "off"]);
  });

  it("keeps only the latest turns of a long thread, each cut short", () => {
    const turns = Array.from({ length: 20 }, (_, index) => ({ who: "you" as const, text: `${index} ${"x".repeat(900)}` }));
    const lines = houseThreadOf(turns).split("\n").slice(2);
    expect(lines).toHaveLength(THREAD_TURNS_AT_MOST);
    expect(lines[0].startsWith("Owner: 8 ")).toBe(true);
    expect(lines.every((line) => line.length <= "Owner: ".length + 800)).toBe(true);
    expect(houseThreadOf([])).toBe("");
  });

  it("refuses to send when there is no crew, and leaves a pre-crew session alone", () => {
    const { desk } = placeWithFakeClaude();
    rmSync(join(desk.claudeHome, "agents"), { recursive: true });
    expect(sendToHouse(desk, PROJECT, "hello")).toMatchObject({ sent: false, reason: expect.stringMatching(/no crew/) });

    mkdirSync(desk.chatsFolder, { recursive: true });
    writeFileSync(join(desk.chatsFolder, "sessions.json"), JSON.stringify({ sessions: { [PROJECT]: SESSION, other: { hexx: SESSION } } }));
    expect(agentSessionsOf(desk.chatsFolder, PROJECT)).toEqual({});
    const made = sessionIdOf(desk.chatsFolder, PROJECT, "hexx", () => "22222222-2222-4333-8444-555555555555");
    expect(made).toBe("22222222-2222-4333-8444-555555555555");
    expect(agentSessionsOf(desk.chatsFolder, "other")).toEqual({ hexx: SESSION });
  });

  it("refuses a second message while a reply is coming, and Stop stops it, keeping what was said", async () => {
    const { desk } = placeWithFakeClaude();
    expect(sendToHouse(desk, PROJECT, "be slow")).toMatchObject({ sent: true });
    await expect.poll(() => chatOfHouse(desk, PROJECT).turns.at(-1)).toEqual({ ...HEXX, text: "Thinking" });
    expect(chatOfHouse(desk, PROJECT).running).toBe(true);
    expect(sendToHouse(desk, PROJECT, "hurry up")).toMatchObject({ sent: false, reason: expect.stringMatching(/still answering/) });

    expect(stopHouseChat(desk, PROJECT)).toEqual({ stopped: true });
    const stopped = await untilAnswered(desk);
    expect(stopped.note).toBe(STOPPED_WORDS);
    expect(stopped.turns[0]).toEqual({ who: "you", text: "be slow" });
    expect(stopHouseChat(desk, PROJECT)).toEqual({ stopped: false });
  });

  it("a command the house's rule refuses comes back with a note", async () => {
    const { desk } = placeWithFakeClaude();
    sendToHouse(desk, PROJECT, "please git push");
    const refused = await untilAnswered(desk);
    expect(refused.note).toBe(DENIED_WORDS);
    expect(refused.turns).toEqual([
      { who: "you", text: "please git push" },
      { ...HEXX, text: "I can't push from here." },
    ]);
  });

  it("only talks to a house on the street with a real folder, and keeps its session while it is moved out", () => {
    const { desk } = placeWithFakeClaude();
    const sessionId = sessionIdOf(desk.chatsFolder, PROJECT, "hexx");
    const movedOut = { ...desk, street: [], houses: houseListOf([]) };
    expect(sendToHouse(movedOut, PROJECT, "hi")).toEqual({ sent: false, reason: `${PROJECT} has no house on the street.` });
    expect(sessionIdOf(desk.chatsFolder, PROJECT, "hexx")).toBe(sessionId);

    const noFolder = { ...desk, street: [{ project: PROJECT }] };
    expect(sendToHouse(noFolder, PROJECT, "hi")).toMatchObject({ sent: false, reason: expect.stringMatching(/doesn't know/) });
    const goneFolder = { ...desk, street: [{ project: PROJECT, folder: "/no/such/folder" }] };
    expect(sendToHouse(goneFolder, PROJECT, "hi")).toMatchObject({ sent: false });
    expect(sendToHouse(desk, PROJECT, "   ")).toMatchObject({ sent: false });
    expect(sendToHouse(desk, PROJECT, "x".repeat(4001))).toMatchObject({ sent: false });
  });
});

// Step 55: the fake claude asks the hub's real MCP server, which waits for the test's click.
describe("approvals in the panel, with a fake claude and the hub's own MCP server", () => {
  async function untilAsked(desk: ChatDesk): Promise<ChatNow> {
    for (let tries = 0; tries < 200; tries += 1) {
      const now = chatOfHouse(desk, PROJECT);
      if (now.approvals.length > 0) return now;
      await wait(50);
    }
    throw new Error("Nothing was asked.");
  }

  /** The owner's click, as the widget sends it: the chat command, straight with node. */
  function answerFromTheShell(desk: ChatDesk, id: string, choice: string) {
    const script = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/house-chat.ts"];
    return run(process.execPath, [...script, "answer", PROJECT, id, choice], { cwd: REPO, env: { ...process.env, HUB_DATABASE_PATH: desk.environment.HUB_DATABASE_PATH } });
  }

  it("shows who wants what while the agent waits, and the owner's Allow lets it finish", async () => {
    const { desk } = placeWithFakeClaude();
    expect(sendToHouse(desk, PROJECT, "read the plan")).toMatchObject({ sent: true, answering: { agent: "jig" } });
    const asked = await untilAsked(desk);
    expect(asked).toMatchObject({ running: true, answering: { agent: "jig", display: "Jig" } });
    expect(asked.approvals).toEqual([{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), words: "Jig wants to read PLAN.md" }]);

    const { stdout } = await answerFromTheShell(desk, asked.approvals[0].id, "allow");
    expect(JSON.parse(stdout)).toEqual({ answered: true });
    const done = await untilAnswered(desk);
    expect(done.turns.at(-1)).toEqual({ who: "agent", agent: "jig", label: "Jig · skeptic", text: "I read PLAN.md." });
    expect(done.note).toBeNull();
    expect(approvalsOf(desk.chatsFolder, PROJECT)).toEqual([]);
  });

  it("the owner's Deny tells the agent no", async () => {
    const { desk } = placeWithFakeClaude();
    sendToHouse(desk, PROJECT, "read the plan");
    const asked = await untilAsked(desk);
    expect(answerHouseApproval(desk, PROJECT, asked.approvals[0].id, "deny")).toEqual({ answered: true });
    expect(answerHouseApproval(desk, PROJECT, asked.approvals[0].id, "allow")).toMatchObject({ answered: false });
    const done = await untilAnswered(desk);
    expect(done.turns.at(-1)?.text).toBe(`I couldn't read PLAN.md: ${OWNER_SAID_NO_WORDS}`);
    expect(done.note).toBe(DENIED_WORDS);
  });

  it("the answer command takes only allow or deny, on a request the running reply waits for", async () => {
    const { desk } = placeWithFakeClaude();
    const nobody = await answerFromTheShell(desk, "11111111-2222-4333-8444-555555555555", "allow");
    expect(JSON.parse(nobody.stdout)).toMatchObject({ answered: false, reason: expect.stringMatching(/isn't waiting/) });
    sendToHouse(desk, PROJECT, "read the plan");
    const asked = await untilAsked(desk);
    const id = asked.approvals[0].id;
    expect(JSON.parse((await answerFromTheShell(desk, id, "yes")).stdout)).toMatchObject({ answered: false });
    expect(JSON.parse((await answerFromTheShell(desk, "../../etc", "allow")).stdout)).toMatchObject({ answered: false });
    expect(stopHouseChat(desk, PROJECT)).toEqual({ stopped: true });
    await untilAnswered(desk);
    expect(JSON.parse((await answerFromTheShell(desk, id, "allow")).stdout)).toMatchObject({ answered: false });
  });

  it("says plainly what each kind of request wants", () => {
    const folder = "/p/kite-shop";
    expect(approvalWordsOf("Jig", "Read", { file_path: "/p/kite-shop/PLAN.md" }, folder)).toBe("Jig wants to read PLAN.md");
    expect(approvalWordsOf("Hexx", "Edit", { file_path: "/Users/someone/.zshrc" }, folder)).toBe("Hexx wants to edit /Users/someone/.zshrc");
    expect(approvalWordsOf("Hexx", "Bash", { command: "npm install left-pad" }, folder)).toBe("Hexx wants to run npm install left-pad");
    expect(approvalWordsOf("Maya", "WebFetch", { url: "https://example.com" }, folder)).toBe("Maya wants to open https://example.com");
    expect(approvalWordsOf("C", "Grep", { pattern: "TODO", path: "/p/kite-shop/src" }, folder)).toBe("C wants to search src for TODO");
    expect(approvalWordsOf("Mello", "mcp__x__y", { a: 1 }, folder)).toBe('Mello wants to use mcp__x__y with {"a":1}');
  });
});

describe("reading a conversation", () => {
  it("shows what the owner and the agent said, leaving out tools, side tasks and the CLI's own notes", () => {
    const lines = [
      { type: "user", timestamp: "2026-12-10T09:00:00.000Z", message: { role: "user", content: "Fix the title" } },
      { type: "assistant", message: { content: [{ type: "text", text: "Looking." }, { type: "tool_use", name: "Read" }] } },
      { type: "user", message: { content: [{ type: "tool_result", content: "file text" }] } },
      { type: "assistant", message: { content: [{ type: "text", text: "Done." }] } },
      { type: "user", isMeta: true, message: { content: "meta" } },
      { type: "user", message: { content: "<command-name>/clear</command-name>" } },
      { type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "side task" }] } },
      { type: "summary", summary: "x" },
    ].map((line) => JSON.stringify(line));
    expect(turnsOfSession([...lines, "not json"])).toEqual([
      { who: "you", text: "Fix the title", at: "2026-12-10T09:00:00.000Z" },
      { who: "agent", text: "Looking.\n\nDone.", at: "" },
    ]);
  });

  it("builds the reply from the words streamed so far, and says when a tool is in use", () => {
    const streamed = [
      { type: "stream_event", event: { type: "message_start" } },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } } },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } } },
    ].map((line) => JSON.stringify(line));
    expect(liveReplyOf(streamed)).toMatchObject({ text: "Hello", finished: false });
    const withTool = [...streamed, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Hello" }, { type: "tool_use", name: "Grep" }] } })];
    expect(liveReplyOf(withTool)).toMatchObject({ text: "Hello", working: "Using Grep" });
  });

  it("finds a session where Claude Code saves it", () => {
    expect(sessionFileOf("/h/.claude", "/srv/me./Projects/kite shop", SESSION)).toBe(`/h/.claude/projects/-srv-me--Projects-kite-shop/${SESSION}.jsonl`);
  });
});

describe("the full view", () => {
  it("opens a terminal script with the session of the agent who answered last, in the house's folder", async () => {
    const { desk, projectFolder } = placeWithFakeClaude();
    const opened: string[] = [];
    expect(openFullView(desk, PROJECT, (file) => opened.push(file))).toMatchObject({ sent: true });
    const hexxSession = sessionIdOf(desk.chatsFolder, PROJECT, "hexx");
    expect(readFileSync(opened[0], "utf8")).toBe(`#!/bin/sh\ncd '${realpathSync(projectFolder)}' || exit 1\nexec claude --agent hexx --session-id ${hexxSession}\n`);

    sendToHouse(desk, PROJECT, "mello, have a look");
    await untilAnswered(desk);
    openFullView(desk, PROJECT, (file) => opened.push(file));
    expect(readFileSync(opened[1], "utf8")).toContain(`exec claude --agent mello --resume ${sessionIdOf(desk.chatsFolder, PROJECT, "mello")}\n`);
  });

  it("quotes the folder for the shell, and takes only a uuid as the session and a plain name as the agent", () => {
    expect(fullViewScript("/p/it's here", "hexx", SESSION, false)).toContain(`cd '/p/it'\\''s here' || exit 1`);
    expect(() => fullViewScript("/p", "hexx", "x; rm -rf ~", false)).toThrow();
    expect(() => fullViewScript("/p", "hexx; rm -rf ~", SESSION, false)).toThrow();
  });
});
