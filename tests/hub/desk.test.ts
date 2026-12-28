import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crewOf } from "../../scripts/hub/crew";
import { DESK_TIMEOUT_MS, deskNowOf, deskReachOf, deskVoiceOf, sendToDesk, stopDesk } from "../../scripts/hub/desk";
import { hallArgsFor, hallFolderOf } from "../../scripts/hub/hall";
import { sessionFileOf, type ChatDesk, type ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { writeInventedCrew } from "./crew-fixture";

const AT = "2026-12-20T10:00:00.000Z";
const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** An invented hub whose launcher only writes down what it was handed; the test's own process stands in as the running reply. */
function inventedDesk() {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-desk-"));
  temporaryFolders.push(root);
  const claudeHome = join(root, "claude-home");
  const hubFolder = join(root, "agent-hub");
  mkdirSync(hubFolder, { recursive: true });
  writeInventedCrew(claudeHome);
  const launched: ChatToLaunch[] = [];
  let made = 0;
  const makeId = () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;
  const desk: ChatDesk = {
    street: [],
    houses: [],
    chatsFolder: join(root, "data", "chats"),
    claudeHome,
    environment: { HOME: root, HUB_PROJECTS_FOLDERS: join(root, "Projects") },
    launch: (chat) => (launched.push(chat), process.pid),
    now: new Date(AT),
    notifier: null,
  };
  const notesFile = join(root, "data", "training", "notes.jsonl");
  return {
    desk,
    launched,
    options: { hubFolder, makeId },
    notes: () => (existsSync(notesFile) ? readFileSync(notesFile, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
    skipWords: (words: string) => {
      mkdirSync(dirname(notesFile), { recursive: true });
      writeFileSync(join(dirname(notesFile), "skip-words.txt"), words);
    },
    saveSession(sessionId: string, said: readonly [string, string][]) {
      const file = sessionFileOf(claudeHome, hubFolder, sessionId);
      mkdirSync(dirname(file), { recursive: true });
      const lines = said.flatMap(([owner, desk]) => [
        { type: "user", timestamp: AT, message: { role: "user", content: owner } },
        { type: "assistant", timestamp: AT, message: { role: "assistant", content: [{ type: "text", text: desk }] } },
      ]);
      writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
    },
  };
}

const endReply = (chat: ChatToLaunch) => writeFileSync(chat.doneFile, JSON.stringify({ runId: chat.runId, exitCode: 0 }));

describe("the desk's claude run", () => {
  it("is the Hall's run, plus the Agent tool and the hub's read-only MCP tools", () => {
    const args = hallArgsFor("plan it", "00000000-0000-4000-8000-000000000001", true, "voice", ["/p/Projects"], false, deskReachOf("/hub"));
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args).not.toContain("--agent");
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain("--permission-prompt-tool");
    expect(after("--permission-mode")).toBe("manual");
    const server = JSON.parse(after("--mcp-config")).mcpServers["agent-hub"];
    expect(server.args.at(-1)).toBe("/hub/mcp/server.ts");
    // With the approvals place set, the server offers only the permission tool.
    expect(server.env).toBeUndefined();
    const allowed = args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools"));
    expect(allowed).toEqual(expect.arrayContaining(["Read", "Agent", "mcp__agent-hub__board", "mcp__agent-hub__village_houses"]));
    expect(allowed.filter((tool) => /report|tick/.test(tool))).toEqual([]);
    expect(args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--"))).toEqual(["Bash", "Edit", "Write", "NotebookEdit"]);
    expect(args.slice(-2)).toEqual(["--", "plan it"]);
  });

  it("speaks as the orchestrator, not crew, and names who it hands to", () => {
    const root = mkdtempSync(join(tmpdir(), "agent-hub-desk-"));
    temporaryFolders.push(root);
    writeInventedCrew(root);
    const voice = deskVoiceOf(crewOf(root));
    expect(voice).toMatch(/You are the orchestrator/);
    expect(voice).toMatch(/not crew/);
    expect(voice).toMatch(/Agent tool/);
    expect(voice).toMatch(/agent-hub MCP tools/);
    expect(voice).toMatch(/Never push/);
    expect(voice).toMatch(/frozen project/);
    expect(voice).toMatch(/Handed: /);
    expect(voice).toContain("- carmina: C, Tester");
  });
});

describe("sending at the desk", () => {
  it("starts one run in the desk's own session under hall/desk, shows it live, and holds the next send", () => {
    const { desk, launched, options } = inventedDesk();
    expect(sendToDesk(desk, "  plan the shirt line ", options)).toEqual({ sent: true });
    expect(launched).toHaveLength(1);
    const [chat] = launched;
    expect(chat.streamFile.startsWith(join(hallFolderOf(desk.chatsFolder), "desk"))).toBe(true);
    expect(chat.timeoutMs).toBe(DESK_TIMEOUT_MS);
    expect(chat.command[chat.command.indexOf("--session-id") + 1]).toBe("00000000-0000-4000-8000-000000000001");
    expect(chat.command.at(-1)).toBe("plan the shirt line");
    expect(deskNowOf(desk, options)).toEqual({ turns: [{ who: "you", text: "plan the shirt line", at: AT }], answering: true });
    expect(sendToDesk(desk, "again", options)).toEqual({ sent: false, reason: "The desk is still working. Wait for it to finish." });
    expect(sendToDesk(desk, "   ", options)).toEqual({ sent: false, reason: "There was nothing to send." });
  });

  it("shows the session once the reply ends, as Desk turns, and resumes the same session next time", () => {
    const { desk, launched, options, saveSession } = inventedDesk();
    sendToDesk(desk, "plan the shirt line", options);
    saveSession("00000000-0000-4000-8000-000000000001", [["plan the shirt line", "On it. Handed: mockups to Sora"]]);
    endReply(launched[0]);
    expect(deskNowOf(desk, options)).toEqual({
      turns: [
        { who: "you", text: "plan the shirt line", at: AT },
        { who: "desk", text: "On it. Handed: mockups to Sora", at: AT },
      ],
      answering: false,
    });
    expect(sendToDesk(desk, "what's next", options)).toEqual({ sent: true });
    expect(launched[1].command[launched[1].command.indexOf("--resume") + 1]).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("keeps each message as a training note in 171's shape, marked desk, but not go-aheads or skip words", () => {
    const { desk, launched, options, notes, saveSession, skipWords } = inventedDesk();
    sendToDesk(desk, "plan the shirt line", options);
    saveSession("00000000-0000-4000-8000-000000000001", [["plan the shirt line", "On it."]]);
    endReply(launched[0]);
    sendToDesk(desk, "ok", options);
    endReply(launched[1]);
    skipWords("secretcorp\n");
    sendToDesk(desk, "tell secretcorp", options);
    endReply(launched[2]);
    sendToDesk(desk, "make it pink", options);
    expect(notes()).toEqual([
      { id: "00000000-0000-4000-8000-000000000003", at: AT, project: "desk", session: "00000000-0000-4000-8000-000000000001", said: "plan the shirt line", before: "", entrypoint: "desk" },
      { id: expect.any(String), at: AT, project: "desk", session: "00000000-0000-4000-8000-000000000001", said: "make it pink", before: "On it.", entrypoint: "desk" },
    ]);
  });

  it("stops nothing when nothing runs, and marks a run whose carrier is gone as ended", () => {
    const { desk, options } = inventedDesk();
    expect(stopDesk(desk)).toEqual({ stopped: false });
    sendToDesk(desk, "plan it", options);
    const started = join(hallFolderOf(desk.chatsFolder), "desk", "reply.started.json");
    writeFileSync(started, JSON.stringify({ ...JSON.parse(readFileSync(started, "utf8")), carrier: "gone" }));
    expect(stopDesk(desk)).toEqual({ stopped: false });
    expect(deskNowOf(desk, options)).toMatchObject({ answering: false, note: "The reply stopped before it finished." });
  });
});
