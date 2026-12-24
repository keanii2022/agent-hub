import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { CREW_MISSION } from "../../config/crew-mission";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { defaultChatRule } from "../../config/houses";
import { hubDataFolderOf, hubLogOf } from "../../lib/hub/hub-log";
import { switchCrewRule } from "../../lib/hub/settings";
import { ownerLogOf } from "../../lib/hub/owner-log";
import {
  CHAT_TIMEOUT_MS,
  DENIED_WORDS,
  PARALLEL_ALLOWED_TOOLS,
  PARALLEL_LABEL,
  PARALLEL_SESSION,
  PARALLEL_TIMEOUT_MS,
  STOPPED_WORDS,
  isParallelRunning,
  runParallel,
  type ChatToLaunch,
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
  addScreenshotPart,
  screenshotOf,
  screenshotsFolderOf,
  SCREENSHOT_BYTES_AT_MOST,
  sendToHouse,
  sessionFileOf,
  sessionIdOf,
  stopHouseChat,
  turnsOfSession,
  CLOCK_BUILD_WORDS,
  type ChatDesk,
  type ChatNow,
  HOUSE_CHAT_VOICE,
} from "../../scripts/hub/talk-to-house";
import { houseListOf } from "../../lib/hub/street-file";
import type { StreetHouse } from "../../lib/village/houses/street";
import { writeInventedCrew } from "./crew-fixture";
import { OWNER_SAID_NO_WORDS } from "../../mcp/permission-tool";
import { APPROVAL_TIMEOUT_MS, approvalsOf } from "../../scripts/hub/chat-approvals";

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

type Place = {
  desk: ChatDesk;
  projectFolder: string;
  claudeHome: string;
  calls(): { args: string[]; cwd: string; apiKey: string | null }[];
  /** Every notice the fake notifier was asked to post, as its command's words. */
  notices(): string[][];
};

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
  const noticesFile = join(root, "notices.jsonl");
  writeFileSync(join(bin, "notify"), `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(noticesFile)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`);
  chmodSync(join(bin, "notify"), 0o755);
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
      notifier: join(bin, "notify"),
    },
    projectFolder,
    claudeHome,
    calls: () =>
      readFileSync(join(claudeHome, "fake-calls.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    notices: () => {
      try {
        return readFileSync(noticesFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      } catch {
        return [];
      }
    },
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
  it("allows reading and editing inside the folder only, read-only git and the tests, asks before a push, and refuses a force push, rm and the web", () => {
    expect(defaultChatRule.allowedTools).toEqual(expect.arrayContaining(["Read(./**)", "Edit(./**)", "Write(./**)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)"]));
    expect(defaultChatRule.allowedTools.filter((tool) => /^(Read|Edit|Write)\(/.test(tool)).every((tool) => tool.endsWith("(./**)"))).toBe(true);
    expect(defaultChatRule.allowedTools.some((tool) => /push|rm|curl|^Bash$|^Bash\(\*/.test(tool))).toBe(false);
    expect(defaultChatRule.disallowedTools).toEqual(
      expect.arrayContaining(["Bash(git push --force:*)", "Bash(git push -f:*)", "Bash(git push --force-with-lease:*)", "Bash(rm:*)", "Bash(curl:*)", "WebFetch"]),
    );
    // A plain push is neither allowed nor refused, so it goes to the owner's Allow / Deny.
    expect(defaultChatRule.disallowedTools).not.toContain("Bash(git push:*)");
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
    expect(Object.keys(kept).sort()).toEqual(["CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "HOME", "LANG", "PATH"]);
    expect(kept.PATH?.split(":")).toEqual(expect.arrayContaining(["/usr/bin", "/h/someone/.local/bin"]));
  });
});

describe("talking to a house's crew, with a fake claude", () => {
  it("streams a reply, keeps one session, and shows the history when asked again", async () => {
    const { desk, calls, projectFolder } = placeWithFakeClaude();
    expect(chatOfHouse(desk, PROJECT)).toEqual({ turns: [], running: false, working: null, ran: null, note: null, answering: null, approvals: [], resumable: false, lastAgent: null, ended: null });

    expect(sendToHouse(desk, PROJECT, "hello there")).toMatchObject({ sent: true });
    expect(await untilAnswered(desk)).toEqual({
      turns: [
        { who: "you", text: "hello there" },
        { ...HEXX, text: "You said: hello there" },
      ],
      running: false,
      working: null,
      ran: null,
      note: null,
      answering: null,
      approvals: [],
      resumable: false,
      lastAgent: { agent: "hexx", display: "Hexx" },
      ended: null,
    });
    // Step 113: the owner's words and how the run ended land in the logs.
    const data = join(desk.chatsFolder, "..");
    expect(ownerLogOf(data, new Date(0))).toMatchObject([{ kind: "said", where: PROJECT, text: "hello there" }]);
    expect(hubLogOf(data, new Date(0)).filter((entry) => entry.kind === "run_finished")).toMatchObject([{ project: PROJECT, job: "house chat", outcome: "ok", exitCode: 0 }]);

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
    expect(turns.map((turn) => (turn.who === "agent" ? `${turn.label}: ${turn.text}` : `You: ${turn.text}`))).toEqual([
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
    // The first message has no thread yet, only how to talk in the chat.
    expect(first[first.indexOf("--append-system-prompt") + 1]).toBe(`${HOUSE_CHAT_VOICE}\n\n${CREW_MISSION}`);
    const thread = second[second.indexOf("--append-system-prompt") + 1].slice(HOUSE_CHAT_VOICE.length + CREW_MISSION.length + 4);
    expect(thread.split("\n").slice(2, 4)).toEqual(["Owner: build the login page", "Hexx · builder: You said: build the login page"]);
    expect(second.slice(second.indexOf("--system-prompt-snapshot"), second.indexOf("--system-prompt-snapshot") + 2)).toEqual(["--system-prompt-snapshot", "off"]);
  });

  it("keeps only the latest turns of a long thread, each cut short", () => {
    const turns = Array.from({ length: 20 }, (_, index) => ({ who: "you" as const, text: `${index} ${"x".repeat(900)}` }));
    const lines = houseThreadOf(turns, "Hexx").split("\n").slice(2, -2);
    expect(lines).toHaveLength(THREAD_TURNS_AT_MOST);
    expect(lines[0].startsWith("Owner: 8 ")).toBe(true);
    expect(lines.every((line) => line.length <= "Owner: ".length + 800)).toBe(true);
    expect(houseThreadOf([], "Hexx")).toBe("");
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
    // Step 60b: a stopped reply offers Resume, to whoever gave it.
    expect(stopped).toMatchObject({ resumable: true, lastAgent: { agent: "hexx" } });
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
    expect(asked.approvals).toEqual([
      { id: expect.stringMatching(/^[0-9a-f-]{36}$/), words: expect.stringMatching(/^Jig wants to read \/.+\/shared\/PLAN\.md$/), chip: expect.stringMatching(/\/shared\/PLAN\.md$/), plain: "Jig wants to read your plan outside this project", risk: "read", askedAt: expect.any(String), timeoutMs: 60 * 60 * 1000 },
    ]);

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

  it("keeps the last shell command, and whether it failed once its result is back (step 76b)", () => {
    const run = (id: string, command: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
    const result = (id: string, isError: boolean) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: "..." }] } });
    expect(liveReplyOf([]).ran).toBeNull();
    expect(liveReplyOf([run("a", "npx vitest run")]).ran).toEqual({ id: "a", command: "npx vitest run", failed: null });
    expect(liveReplyOf([run("a", "npx vitest run"), result("a", true)]).ran).toEqual({ id: "a", command: "npx vitest run", failed: true });
    expect(liveReplyOf([run("a", "npx vitest run"), result("a", true), run("b", "npx vitest run"), result("b", false)]).ran).toEqual({ id: "b", command: "npx vitest run", failed: false });
    // Another tool's result never settles the command.
    expect(liveReplyOf([run("a", "npm test"), result("z", true)]).ran?.failed).toBeNull();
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

// Step 60: what a real widget chat got wrong.
describe("follow-ups, the thread's framing, and notices", () => {
  const agentsCalled = (place: Place) => place.calls().map(({ args }) => args[args.indexOf("--agent") + 1]);

  it("keeps a follow-up with whoever answered last, and sends phone and tunnel work to the builder", async () => {
    const place = placeWithFakeClaude();
    for (const message of ["C, try to break the login", "so tell me what happened so i can fix it", "ah so test it on my phone? Start a tunnel"]) {
      expect(sendToHouse(place.desk, PROJECT, message)).toMatchObject({ sent: true });
      await untilAnswered(place.desk);
    }
    expect(agentsCalled(place)).toEqual(["carmina", "carmina", "hexx"]);
  });

  // The cause of "No response requested.": step 55 told every agent "each message goes to whichever crew member it is for",
  // so a follow-up to C's reply, routed to Hexx, read as meant for C. The thread is background; the new message is the task.
  it("frames the shared thread as answered background, without the new message, and names the answering agent as the one to answer", async () => {
    const place = placeWithFakeClaude();
    for (const message of ["C, try to break the login", "hexx, so tell me what happened so i can fix it"]) {
      sendToHouse(place.desk, PROJECT, message);
      await untilAnswered(place.desk);
    }
    const args = place.calls()[1].args;
    expect(args.slice(-2)).toEqual(["--", "hexx, so tell me what happened so i can fix it"]);
    expect(args[args.indexOf("--append-system-prompt") + 1]).toBe(
      [
        HOUSE_CHAT_VOICE,
        "",
        CREW_MISSION,
        "",
        "Earlier in this house's chat, which the whole crew shares (oldest first; all of it already answered):",
        "",
        "Owner: C, try to break the login",
        "C · tester: You said: C, try to break the login",
        "",
        "That is background only. The owner's new message, sent after all of it, is for you, Hexx: answer it, even when it follows up on what someone else said.",
      ].join("\n"),
    );
    expect(args.filter((word) => word.includes("so tell me what happened"))).toHaveLength(1);
    expect(args.filter((word) => /bypass|dontAsk|^auto$|dangerously|acceptEdits/i.test(word))).toEqual([]);
  });

  it("posts a notice when a reply ends, none when the owner stops it, and none without a notifier", async () => {
    const place = placeWithFakeClaude();
    sendToHouse(place.desk, PROJECT, "hello there");
    await untilAnswered(place.desk);
    await expect.poll(() => place.notices()).toEqual([["-e", 'display notification "Hexx answered in kite-shop" with title "agent-hub"']]);

    sendToHouse(place.desk, PROJECT, "be slow");
    await expect.poll(() => chatOfHouse(place.desk, PROJECT).turns.at(-1)?.text).toBe("Thinking");
    stopHouseChat(place.desk, PROJECT);
    await untilAnswered(place.desk);
    sendToHouse({ ...place.desk, notifier: null }, PROJECT, "and again");
    await untilAnswered(place.desk);
    await wait(200);
    expect(place.notices()).toHaveLength(1);
  });

  it("posts a notice when an approval starts waiting", async () => {
    const place = placeWithFakeClaude();
    sendToHouse(place.desk, PROJECT, "read the plan");
    await expect.poll(() => place.notices(), { timeout: 10_000 }).toEqual([["-e", 'display notification "Jig needs your OK in kite-shop" with title "agent-hub"']]);
    stopHouseChat(place.desk, PROJECT);
    await untilAnswered(place.desk);
  });
});

describe("screenshots in the chat", () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
  const SHOT = "33333333-2222-4333-8444-555555555555";

  function sendPieces(chatsFolder: string, id: string, bytes: Buffer) {
    const whole = bytes.toString("base64");
    const half = Math.floor(whole.length / 8) * 4;
    return [whole.slice(0, half), whole.slice(half)].map((part, at) => addScreenshotPart(chatsFolder, PROJECT, id, String(at), part));
  }

  it("keeps a pasted screenshot, sends its whole path with an instruction to look, lets the agent read it, and shows it on the owner's turn", async () => {
    const place = placeWithFakeClaude();
    expect(sendPieces(place.desk.chatsFolder, SHOT, PNG)).toEqual([{ added: true }, { added: true }]);
    expect(sendToHouse(place.desk, PROJECT, "", { screenshots: [SHOT] })).toMatchObject({ sent: true, answering: { agent: "sora" } });
    const done = await untilAnswered(place.desk);

    const folder = realpathSync(screenshotsFolderOf(place.desk.chatsFolder, PROJECT));
    const path = join(folder, `${SHOT}.png`);
    expect(readFileSync(path)).toEqual(PNG);
    const args = place.calls()[0].args;
    expect(args.at(-1)).toBe(`[The owner sent a screenshot: ${path}. Look at it with the Read tool before you answer.]`);
    expect(args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools"))).toEqual([...defaultChatRule.allowedTools, `Read(/${folder}/**)`]);
    expect(done.turns[0]).toEqual({ who: "you", text: "", screenshot: `${SHOT}.png`, screenshots: [`${SHOT}.png`] });
    expect(screenshotOf(place.desk.chatsFolder, PROJECT, `${SHOT}.png`)).toEqual({ screenshot: `data:image/png;base64,${PNG.toString("base64")}` });
    expect(screenshotOf(place.desk.chatsFolder, PROJECT, "../sessions.json")).toEqual({ screenshot: null });
  });

  it("sends a screenshot that says it shows a bug to the builder, with the words first; later replies don't get to read screenshots", async () => {
    const place = placeWithFakeClaude();
    sendPieces(place.desk.chatsFolder, SHOT, PNG);
    expect(sendToHouse(place.desk, PROJECT, "this is broken", { screenshots: [SHOT] })).toMatchObject({ sent: true, answering: { agent: "hexx" } });
    const done = await untilAnswered(place.desk);
    expect(done.turns[0]).toEqual({ who: "you", text: "this is broken", screenshot: `${SHOT}.png`, screenshots: [`${SHOT}.png`] });
    expect(place.calls()[0].args.at(-1)).toMatch(/^this is broken\n\n\[The owner sent a screenshot: \/.+\.png\. Look at it/);
    sendToHouse(place.desk, PROJECT, "thanks");
    await untilAnswered(place.desk);
    const later = place.calls()[1].args;
    expect(later.slice(later.indexOf("--allowedTools") + 1, later.indexOf("--disallowedTools"))).toEqual([...defaultChatRule.allowedTools]);
  });

  it("takes only a PNG or JPG, no bigger than the cap, from a plain id", () => {
    const place = placeWithFakeClaude();
    const { chatsFolder } = place.desk;
    expect(addScreenshotPart(chatsFolder, PROJECT, "../escape", "0", "AAAA")).toMatchObject({ added: false });
    expect(addScreenshotPart(chatsFolder, PROJECT, SHOT, "0", "not base64!")).toMatchObject({ added: false });
    expect(addScreenshotPart(chatsFolder, PROJECT, SHOT, "1", "AAAA")).toMatchObject({ added: false });
    sendPieces(chatsFolder, SHOT, Buffer.from("GIF89a and more"));
    expect(sendToHouse(place.desk, PROJECT, "look", { screenshots: [SHOT] })).toEqual({ sent: false, reason: "Only a PNG or JPG screenshot can be sent." });
    expect(sendToHouse(place.desk, PROJECT, "look", { screenshots: [SHOT] })).toEqual({ sent: false, reason: "The screenshot didn't arrive. Paste it again." });
    const big = Buffer.alloc(SCREENSHOT_BYTES_AT_MOST + 3, 1).toString("base64");
    expect(addScreenshotPart(chatsFolder, PROJECT, SHOT, "0", big)).toEqual({ added: false, reason: "That screenshot is too big: 5 MB at most." });
  });
});

describe("the Parallel button (step 60d)", () => {
  const allowedOf = (args: readonly string[]) => args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools"));
  const disallowedOf = (args: readonly string[]) => args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--"));

  /** A desk whose launcher only writes down what it was handed; the test's own process stands in as the running reply. */
  function deskThatRecords(): { desk: ChatDesk; launched: ChatToLaunch[] } {
    const launched: ChatToLaunch[] = [];
    const { desk } = placeWithFakeClaude();
    const launch = (chat: ChatToLaunch) => {
      launched.push(chat);
      return process.pid;
    };
    return { desk: { ...desk, launch }, launched };
  }

  it("starts a new reply blank, never with the last reply's words while the carrier is still starting", async () => {
    const { desk } = placeWithFakeClaude();
    expect(sendToHouse(desk, PROJECT, "first")).toMatchObject({ sent: true });
    await untilAnswered(desk);
    // The test's own process stands in for a carrier that hasn't opened the stream yet.
    const slowToStart = { ...desk, launch: () => process.pid };
    expect(sendToHouse(slowToStart, PROJECT, "second")).toMatchObject({ sent: true });
    const now = chatOfHouse(slowToStart, PROJECT);
    expect(now.running).toBe(true);
    expect(now.turns.at(-1)).toEqual({ who: "you", text: "second" });
  });

  it("sends /parallel as the main thread with subagents, skills and the git it needs allowed, never push or force, no loose modes, and hours on the clock", () => {
    const { desk, launched } = deskThatRecords();
    expect(runParallel(desk, PROJECT)).toMatchObject({ sent: true, answering: { agent: "hexx", display: "Crew" } });
    const { command, timeoutMs } = launched[0];
    // Step 60e: no --agent, so /parallel isn't bound by a crew agent's no-spawning rule and can run the builder's copies.
    expect(command.slice(0, 3)).toEqual(["claude", "-p", "--output-format"]);
    expect(command).not.toContain("--agent");
    expect(command.slice(-2)).toEqual(["--", "/parallel"]);
    expect(command.slice(command.indexOf("--permission-mode"), command.indexOf("--permission-mode") + 2)).toEqual(["--permission-mode", "manual"]);
    expect(command.filter((word) => /bypass|dontAsk|^auto$|dangerously|acceptEdits/i.test(word))).toEqual([]);

    const allowed = allowedOf(command);
    expect(allowed).toEqual([...defaultChatRule.allowedTools, ...PARALLEL_ALLOWED_TOOLS]);
    expect(allowed).toEqual(
      expect.arrayContaining([
        "Task",
        "Skill",
        "Bash(git worktree:*)",
        "Bash(git checkout:*)",
        "Bash(git switch:*)",
        "Bash(git branch:*)",
        "Bash(git merge:*)",
        "Bash(git add:*)",
        "Bash(git commit:*)",
        "Bash(git rev-parse:*)",
        "Bash(git remote -v)",
        "Bash(git ls-remote:*)",
      ]),
    );
    // The only pushes are the run's own working branch, never main or a force.
    expect(allowed.filter((tool) => /push/.test(tool))).toEqual(["Bash(git push -u origin parallel/*)", "Bash(git push origin parallel/*)"]);
    expect(allowed.filter((tool) => /force|^Bash$|^Bash\(\*|rm/.test(tool))).toEqual([]);
    expect(disallowedOf(command)).toEqual([...defaultChatRule.disallowedTools, "Bash(git branch -d:*)", "Bash(git branch -D:*)", "Bash(git branch --delete:*)"]);
    expect(defaultChatRule.disallowedTools.filter((tool) => /force|-f:/.test(tool))).toHaveLength(3);
    expect(timeoutMs).toBe(PARALLEL_TIMEOUT_MS);
    expect(PARALLEL_TIMEOUT_MS).toBeGreaterThan(CHAT_TIMEOUT_MS);
    expect(isParallelRunning(desk.chatsFolder, PROJECT)).toBe(true);
  });

  it("leaves a normal reply's rule and clock as they were", () => {
    const { desk, launched } = deskThatRecords();
    expect(sendToHouse(desk, PROJECT, "build the next step")).toMatchObject({ sent: true });
    expect(launched[0].command.slice(0, 4)).toEqual(["claude", "-p", "--agent", "hexx"]);
    expect(allowedOf(launched[0].command)).toEqual([...defaultChatRule.allowedTools]);
    expect(disallowedOf(launched[0].command)).toEqual([...defaultChatRule.disallowedTools]);
    expect(launched[0].timeoutMs).toBe(CHAT_TIMEOUT_MS);
    expect(isParallelRunning(desk.chatsFolder, PROJECT)).toBe(false);
    const { desk: other } = deskThatRecords();
    expect(sendToHouse(other, PROJECT, "/parallel and also this", { parallel: true })).toMatchObject({ sent: false });
  });

  it("leaves a Can item switched off in Settings out of the run's rule, so it asks first", () => {
    const { desk, launched } = deskThatRecords();
    expect(switchCrewRule(hubDataFolderOf(desk.chatsFolder), "change", false)).not.toBeNull();
    expect(sendToHouse(desk, PROJECT, "build the next step")).toMatchObject({ sent: true });
    expect(allowedOf(launched[0].command)).toEqual(defaultChatRule.allowedTools.filter((tool) => tool !== "Edit(./**)" && tool !== "Write(./**)"));
    expect(disallowedOf(launched[0].command)).toEqual([...defaultChatRule.disallowedTools]);
  });

  // Step 63b: typing /parallel is pressing the button, never a crew agent's reply.
  it("runs a typed /parallel exactly like the button, and refuses it with other words", () => {
    const typed = deskThatRecords();
    const pressed = deskThatRecords();
    expect(sendToHouse(typed.desk, PROJECT, " /parallel ")).toMatchObject({ sent: true, answering: { agent: "hexx", display: "Crew" } });
    expect(runParallel(pressed.desk, PROJECT)).toMatchObject({ sent: true });
    const [typedRun, pressedRun] = [typed.launched[0], pressed.launched[0]];
    expect(typedRun.command).not.toContain("--agent");
    expect(allowedOf(typedRun.command)).toEqual(allowedOf(pressedRun.command));
    expect(disallowedOf(typedRun.command)).toEqual(disallowedOf(pressedRun.command));
    expect(typedRun.timeoutMs).toBe(PARALLEL_TIMEOUT_MS);
    expect(isParallelRunning(typed.desk.chatsFolder, PROJECT)).toBe(true);
    expect(agentSessionsOf(typed.desk.chatsFolder, PROJECT)).toEqual({ [PARALLEL_SESSION]: expect.any(String) });
    const { desk } = deskThatRecords();
    expect(sendToHouse(desk, PROJECT, "/parallel and also this")).toMatchObject({ sent: false });
  });

  it("shows the owner's turn as /parallel while it runs and once the session saved it, and Stop ends the run", async () => {
    const { desk } = placeWithFakeClaude();
    expect(runParallel(desk, PROJECT)).toMatchObject({ sent: true });
    await expect.poll(() => chatOfHouse(desk, PROJECT).turns.at(-1)).toEqual({ who: "agent", agent: PARALLEL_SESSION, label: PARALLEL_LABEL, text: "Thinking" });
    expect(chatOfHouse(desk, PROJECT).turns[0]).toEqual({ who: "you", text: "/parallel" });
    expect(isParallelRunning(desk.chatsFolder, PROJECT)).toBe(true);
    expect(runParallel(desk, PROJECT)).toMatchObject({ sent: false, reason: expect.stringMatching(/still answering/) });

    expect(stopHouseChat(desk, PROJECT)).toEqual({ stopped: true });
    const stopped = await untilAnswered(desk);
    expect(isParallelRunning(desk.chatsFolder, PROJECT)).toBe(false);
    expect(stopped.turns[0]).toEqual({ who: "you", text: "/parallel" });
    // Pressing Parallel again picks a stopped run up; Resume would send it to one agent instead.
    expect(stopped.resumable).toBe(false);
    const saved = [
      { type: "user", timestamp: "2026-12-10T09:00:00.000Z", message: { content: "<command-message>parallel</command-message>\n<command-name>/parallel</command-name>" } },
      { type: "user", isMeta: true, message: { content: [{ type: "text", text: "When this command is invoked" }] } },
    ].map((line) => JSON.stringify(line));
    expect(turnsOfSession(saved)).toEqual([{ who: "you", text: "/parallel", at: "2026-12-10T09:00:00.000Z" }]);
  });

  it("shows a /parallel the crew clock sent as a quiet clock line, and Keani's own as Keani's", () => {
    const parallelLine = (timestamp: string) => JSON.stringify({ type: "user", timestamp, message: { content: "<command-message>parallel</command-message>\n<command-name>/parallel</command-name>" } });
    const reply = (timestamp: string) => JSON.stringify({ type: "assistant", timestamp, message: { content: [{ type: "text", text: "Nothing left to build." }] } });
    const saved = [parallelLine("2026-12-15T02:59:00.000Z"), reply("2026-12-15T03:00:00.000Z"), parallelLine("2026-12-15T09:00:00.000Z")];
    expect(turnsOfSession(saved, [0]).map((turn) => turn.who)).toEqual(["clock", "agent", "you"]);
    expect(turnsOfSession(saved, [0])[0]).toEqual({ who: "clock", text: CLOCK_BUILD_WORDS, at: "2026-12-15T02:59:00.000Z" });
    expect(turnsOfSession(saved).map((turn) => turn.who)).toEqual(["you", "agent", "you"]);
  });

  it("writes down where a clock-started Parallel run begins, and shows it as the clock's while it runs", () => {
    const { desk } = deskThatRecords();
    expect(runParallel(desk, PROJECT, { unattended: true })).toMatchObject({ sent: true });
    expect(chatOfHouse(desk, PROJECT).turns.at(-1)).toEqual({ who: "clock", text: CLOCK_BUILD_WORDS });
    const sessionId = agentSessionsOf(desk.chatsFolder, PROJECT)[PARALLEL_SESSION];
    expect(JSON.parse(readFileSync(join(desk.chatsFolder, `${PROJECT}.clock-runs.json`), "utf8"))).toEqual([{ sessionId, linesBefore: 0 }]);
  });

  it("leaves out the summary the CLI saves when a long session is compacted", () => {
    const saved = [
      { type: "user", isCompactSummary: true, timestamp: "2026-12-14T09:00:00.000Z", message: { content: "This session is being continued from a previous conversation." } },
      { type: "user", timestamp: "2026-12-14T09:01:00.000Z", message: { content: "Hello" } },
    ].map((line) => JSON.stringify(line));
    expect(turnsOfSession(saved)).toEqual([{ who: "you", text: "Hello", at: "2026-12-14T09:01:00.000Z" }]);
  });

  it("keeps the Parallel run in a session of its own, so the builder's next normal reply resumes his own session as him", () => {
    const { desk, launched } = deskThatRecords();
    const ids = ["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000003", "aaaaaaaa-0000-4000-8000-000000000004"];
    const makeId = () => ids.shift() as string;
    const hexxSession = sessionIdOf(desk.chatsFolder, PROJECT, "hexx", makeId);
    const sessionOf = (args: readonly string[]) => args[Math.max(args.indexOf("--resume"), args.indexOf("--session-id")) + 1];

    expect(runParallel(desk, PROJECT, { makeId })).toMatchObject({ sent: true });
    const parallelSession = agentSessionsOf(desk.chatsFolder, PROJECT)[PARALLEL_SESSION];
    expect(parallelSession).toBeDefined();
    expect(parallelSession).not.toBe(hexxSession);
    expect(sessionOf(launched[0].command)).toBe(parallelSession);

    writeFileSync(join(desk.chatsFolder, `${PROJECT}.done.json`), JSON.stringify({ runId: JSON.parse(readFileSync(join(desk.chatsFolder, `${PROJECT}.started.json`), "utf8")).runId, exitCode: 0 }));
    expect(sendToHouse(desk, PROJECT, "build the next step", { makeId })).toMatchObject({ sent: true, answering: { agent: "hexx" } });
    expect(launched[1].command.slice(0, 4)).toEqual(["claude", "-p", "--agent", "hexx"]);
    expect(sessionOf(launched[1].command)).toBe(hexxSession);
    expect(agentSessionsOf(desk.chatsFolder, PROJECT).hexx).toBe(hexxSession);
  });

  it("opens the full view of a Parallel run as the main thread, in the run's own session", () => {
    const { desk } = deskThatRecords();
    expect(runParallel(desk, PROJECT)).toMatchObject({ sent: true });
    writeFileSync(join(desk.chatsFolder, `${PROJECT}.done.json`), JSON.stringify({ runId: JSON.parse(readFileSync(join(desk.chatsFolder, `${PROJECT}.started.json`), "utf8")).runId, exitCode: 0 }));
    const opened: string[] = [];
    expect(openFullView(desk, PROJECT, (file) => opened.push(file))).toEqual({ sent: true });
    const script = readFileSync(opened[0], "utf8");
    expect(script).not.toContain("--agent");
    expect(script).toContain(`exec claude --session-id ${agentSessionsOf(desk.chatsFolder, PROJECT)[PARALLEL_SESSION]}`);
    expect(fullViewScript("/p", null, SESSION, false)).toBe(`#!/bin/sh\ncd '/p' || exit 1\nexec claude --resume ${SESSION}\n`);
  });
});

describe("the plan's basics in every reply (step 60e)", () => {
  it("appends the house's progress, current step and goal before the shared thread, so no Read of PLAN.md is needed for them", () => {
    const launched: ChatToLaunch[] = [];
    const { desk, projectFolder } = placeWithFakeClaude();
    writeFileSync(join(projectFolder, "PLAN.md"), "# Plan\n\n### 1. Kites\n- **Status:** done\n\n### 2. Strings\n- **Status:** current\n- Scope: tie every kite to a string.\n\n### 3. Tails\n- **Status:** not started\n- Goal: add tails.\n");
    const recording = { ...desk, launch: (chat: ChatToLaunch) => (launched.push(chat), process.pid) };
    expect(sendToHouse(recording, PROJECT, "what's next?")).toMatchObject({ sent: true });
    const context = launched[0].command[launched[0].command.indexOf("--append-system-prompt") + 1];
    expect(context).toContain("1 of 3 steps done");
    expect(context).toContain("- Step 2: Strings\n  Goal: tie every kite to a string.");
    expect(context).toContain("Next step not done yet:\n- Step 3: Tails\n  Goal: add tails.");
  });
});

describe("waiting on the owner (step 60e)", () => {
  it("gives an approval an hour, and a normal reply's clock room for a whole wait on top of ten minutes of work", () => {
    expect(APPROVAL_TIMEOUT_MS).toBe(60 * 60 * 1000);
    expect(CHAT_TIMEOUT_MS).toBe(10 * 60 * 1000 + APPROVAL_TIMEOUT_MS);
  });
});

describe("the crew's share of the 5-hour window (step 68)", () => {
  it("starts no house reply once the crew has used its share, and keeps the last reply's reading after the stream is emptied", async () => {
    const { desk } = placeWithFakeClaude();
    const resetsAt = desk.now.getTime() / 1000 + 3600;
    const reading = (utilization: number) => JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization, resetsAt, status: "allowed" } } } });
    mkdirSync(desk.chatsFolder, { recursive: true });
    writeFileSync(join(desk.chatsFolder, `${PROJECT}.stream.jsonl`), reading(0.4) + "\n");
    const recorded = { ...desk, launch: () => process.pid };
    expect(sendToHouse(recorded, PROJECT, "under the share")).toMatchObject({ sent: true });
    expect(readFileSync(join(desk.chatsFolder, `${PROJECT}.stream.jsonl`), "utf8")).toBe("");
    expect(JSON.parse(readFileSync(join(desk.chatsFolder, "window-use.json"), "utf8"))).toMatchObject({ used: 0.4, resetsAt });
    writeFileSync(join(desk.chatsFolder, "window-use.json"), JSON.stringify({ used: 0.6, resetsAt }));
    expect(sendToHouse(desk, "another-house", "crew work over the share", { unattended: true })).toMatchObject({ sent: false, reason: expect.stringMatching(/resting\. It picks back up at/) });
  });

  it("lets Keani's own message past the crew's share, and stops it only once the whole window is used", () => {
    const { desk } = placeWithFakeClaude();
    const resetsAt = desk.now.getTime() / 1000 + 3600;
    mkdirSync(desk.chatsFolder, { recursive: true });
    writeFileSync(join(desk.chatsFolder, "window-use.json"), JSON.stringify({ used: 0.8, resetsAt }));
    const recorded = { ...desk, launch: () => process.pid };
    expect(sendToHouse(recorded, PROJECT, "my own question")).toMatchObject({ sent: true });
    writeFileSync(join(desk.chatsFolder, "window-use.json"), JSON.stringify({ used: 1, resetsAt }));
    expect(sendToHouse(recorded, PROJECT, "and another")).toMatchObject({ sent: false, reason: expect.stringMatching(/^This 5-hour window is used up\. It picks back up at/) });
  });
});
