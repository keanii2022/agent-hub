import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { defaultChatRule } from "../../config/houses";
import {
  DENIED_WORDS,
  STOPPED_WORDS,
  carryingChatLauncher,
  chatEnvironment,
  chatOfHouse,
  claudeArgsFor,
  fullViewScript,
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

const FAKE_CLAUDE = join(import.meta.dirname, "fake-claude.mjs");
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

/** A street with one invented project, a fake `claude` first on PATH, and Claude Code's folder in the test's own place. */
function placeWithFakeClaude(street?: (folder: string) => StreetHouse[]): Place {
  const root = temporaryFolder();
  const projectFolder = join(root, "Projects", PROJECT);
  const claudeHome = join(root, "claude-home");
  const bin = join(root, "bin");
  for (const folder of [projectFolder, claudeHome, bin]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(bin, "claude"), `#!${process.execPath}\nimport(${JSON.stringify(FAKE_CLAUDE)});\n`);
  chmodSync(join(bin, "claude"), 0o755);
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

describe("the rule a house's Claude runs under", () => {
  it("allows reading and editing inside the folder only, read-only git and the tests, and refuses push, rm and the web", () => {
    expect(defaultChatRule.allowedTools).toEqual(expect.arrayContaining(["Read(./**)", "Edit(./**)", "Write(./**)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)"]));
    expect(defaultChatRule.allowedTools.filter((tool) => /^(Read|Edit|Write)\(/.test(tool)).every((tool) => tool.endsWith("(./**)"))).toBe(true);
    expect(defaultChatRule.allowedTools.some((tool) => /push|rm|curl|^Bash$|^Bash\(\*/.test(tool))).toBe(false);
    expect(defaultChatRule.disallowedTools).toEqual(expect.arrayContaining(["Bash(git push:*)", "Bash(rm:*)", "Bash(curl:*)", "WebFetch"]));
  });

  it("runs headless, streamed, with no looser mode, and the message after \"--\" so it is never read as a flag", () => {
    const first = claudeArgsFor("-rf everything", SESSION, true, defaultChatRule);
    expect(first.slice(0, 2)).toEqual(["claude", "-p"]);
    expect(first).toEqual(expect.arrayContaining(["--output-format", "stream-json", "--verbose", "--include-partial-messages"]));
    expect(first.slice(first.indexOf("--permission-mode"), first.indexOf("--permission-mode") + 2)).toEqual(["--permission-mode", "default"]);
    expect(first.slice(first.indexOf("--session-id"), first.indexOf("--session-id") + 2)).toEqual(["--session-id", SESSION]);
    expect(first.slice(-2)).toEqual(["--", "-rf everything"]);
    expect(first.slice(first.indexOf("--disallowedTools") + 1, -2)).toEqual([...defaultChatRule.disallowedTools]);
    const later = claudeArgsFor("hi", SESSION, false, defaultChatRule);
    expect(later).not.toContain("--session-id");
    expect(later.slice(later.indexOf("--resume"), later.indexOf("--resume") + 2)).toEqual(["--resume", SESSION]);
  });

  it("passes on only a few settings, never an API key or the hub's own", () => {
    const kept = chatEnvironment({ PATH: "/usr/bin", HOME: "/h/someone", LANG: "en", ANTHROPIC_API_KEY: "invented-key", HUB_DATABASE_PATH: "/x" });
    expect(Object.keys(kept).sort()).toEqual(["HOME", "LANG", "PATH"]);
    expect(kept.PATH?.split(":")).toEqual(expect.arrayContaining(["/usr/bin", "/h/someone/.local/bin"]));
  });
});

describe("talking to a house's Claude, with a fake claude", () => {
  it("streams a reply, keeps one session, and shows the history when asked again", async () => {
    const { desk, calls, projectFolder } = placeWithFakeClaude();
    expect(chatOfHouse(desk, PROJECT)).toEqual({ turns: [], running: false, working: null, note: null });

    expect(sendToHouse(desk, PROJECT, "hello there")).toEqual({ sent: true });
    expect(await untilAnswered(desk)).toEqual({
      turns: [
        { who: "you", text: "hello there" },
        { who: "claude", text: "You said: hello there" },
      ],
      running: false,
      working: null,
      note: null,
    });

    expect(sendToHouse(desk, PROJECT, "and again")).toEqual({ sent: true });
    const later = await untilAnswered(desk);
    expect(later.turns.map((turn) => turn.text)).toEqual(["hello there", "You said: hello there", "and again", "You said: and again"]);

    const [first, second] = calls();
    expect(first.cwd).toBe(realpathSync(projectFolder));
    expect(first.apiKey).toBeNull();
    const sessionId = first.args[first.args.indexOf("--session-id") + 1];
    expect(second.args.slice(second.args.indexOf("--resume"), second.args.indexOf("--resume") + 2)).toEqual(["--resume", sessionId]);
    expect(sessionIdOf(desk.chatsFolder, PROJECT)).toBe(sessionId);
  });

  it("refuses a second message while a reply is coming, and closing the box stops it, keeping what was said", async () => {
    const { desk } = placeWithFakeClaude();
    expect(sendToHouse(desk, PROJECT, "be slow")).toEqual({ sent: true });
    await expect.poll(() => chatOfHouse(desk, PROJECT).turns.at(-1)).toEqual({ who: "claude", text: "Thinking" });
    expect(chatOfHouse(desk, PROJECT).running).toBe(true);
    expect(sendToHouse(desk, PROJECT, "hurry up")).toMatchObject({ sent: false, reason: expect.stringMatching(/still answering/) });

    expect(stopHouseChat(desk, PROJECT)).toEqual({ stopped: true });
    const stopped = await untilAnswered(desk);
    expect(stopped.note).toBe(STOPPED_WORDS);
    expect(stopped.turns[0]).toEqual({ who: "you", text: "be slow" });
    expect(stopHouseChat(desk, PROJECT)).toEqual({ stopped: false });
  });

  it("a command the house's rule refuses comes back with a note to open the full view", async () => {
    const { desk } = placeWithFakeClaude();
    sendToHouse(desk, PROJECT, "please git push");
    const refused = await untilAnswered(desk);
    expect(refused.note).toBe(DENIED_WORDS);
    expect(refused.turns).toEqual([
      { who: "you", text: "please git push" },
      { who: "claude", text: "I can't push from here." },
    ]);
  });

  it("only talks to a house on the street with a real folder, and keeps its session while it is moved out", () => {
    const { desk } = placeWithFakeClaude();
    const sessionId = sessionIdOf(desk.chatsFolder, PROJECT);
    const movedOut = { ...desk, street: [], houses: houseListOf([]) };
    expect(sendToHouse(movedOut, PROJECT, "hi")).toEqual({ sent: false, reason: `${PROJECT} has no house on the street.` });
    expect(sessionIdOf(desk.chatsFolder, PROJECT)).toBe(sessionId);

    const noFolder = { ...desk, street: [{ project: PROJECT }] };
    expect(sendToHouse(noFolder, PROJECT, "hi")).toMatchObject({ sent: false, reason: expect.stringMatching(/doesn't know/) });
    const goneFolder = { ...desk, street: [{ project: PROJECT, folder: "/no/such/folder" }] };
    expect(sendToHouse(goneFolder, PROJECT, "hi")).toMatchObject({ sent: false });
    expect(sendToHouse(desk, PROJECT, "   ")).toMatchObject({ sent: false });
    expect(sendToHouse(desk, PROJECT, "x".repeat(4001))).toMatchObject({ sent: false });
  });
});

describe("reading a conversation", () => {
  it("shows what the owner and Claude said, leaving out tools, side tasks and the CLI's own notes", () => {
    const lines = [
      { type: "user", message: { role: "user", content: "Fix the title" } },
      { type: "assistant", message: { content: [{ type: "text", text: "Looking." }, { type: "tool_use", name: "Read" }] } },
      { type: "user", message: { content: [{ type: "tool_result", content: "file text" }] } },
      { type: "assistant", message: { content: [{ type: "text", text: "Done." }] } },
      { type: "user", isMeta: true, message: { content: "meta" } },
      { type: "user", message: { content: "<command-name>/clear</command-name>" } },
      { type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "side task" }] } },
      { type: "summary", summary: "x" },
    ].map((line) => JSON.stringify(line));
    expect(turnsOfSession([...lines, "not json"])).toEqual([
      { who: "you", text: "Fix the title" },
      { who: "claude", text: "Looking.\n\nDone." },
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
  it("opens a terminal script that resumes the house's session in its folder", async () => {
    const { desk, projectFolder } = placeWithFakeClaude();
    const opened: string[] = [];
    expect(openFullView(desk, PROJECT, (file) => opened.push(file))).toEqual({ sent: true });
    const sessionId = sessionIdOf(desk.chatsFolder, PROJECT);
    expect(readFileSync(opened[0], "utf8")).toBe(`#!/bin/sh\ncd '${realpathSync(projectFolder)}' || exit 1\nexec claude --session-id ${sessionId}\n`);

    sendToHouse(desk, PROJECT, "hi");
    await untilAnswered(desk);
    openFullView(desk, PROJECT, (file) => opened.push(file));
    expect(readFileSync(opened[1], "utf8")).toContain(`exec claude --resume ${sessionId}\n`);
  });

  it("quotes the folder for the shell, and takes only a uuid as the session", () => {
    expect(fullViewScript("/p/it's here", SESSION, false)).toContain(`cd '/p/it'\\''s here' || exit 1`);
    expect(() => fullViewScript("/p", "x; rm -rf ~", false)).toThrow();
  });
});
