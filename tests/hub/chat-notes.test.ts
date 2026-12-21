import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gatherChatNotes, isGoAhead, isSkippedFolder, notesOfLines, skipWordsOf } from "../../scripts/hub/chat-notes";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const typed = (uuid: string, content: string, extra: object = {}) => JSON.stringify({ type: "user", uuid, timestamp: "2026-12-20T10:00:00Z", sessionId: "s1", entrypoint: "claude-desktop", message: { role: "user", content }, ...extra });
const replied = (...texts: string[]) => JSON.stringify({ type: "assistant", message: { content: [{ type: "thinking", thinking: "hm" }, ...texts.map((text) => ({ type: "text", text })), { type: "tool_use", name: "Bash" }] } });

describe("pulling Keani's notes out of a chat", () => {
  it("keeps typed messages with the assistant's last words before each", () => {
    const notes = notesOfLines([replied("first", "  the hall is done  "), typed("u1", "looks broken and cramped"), typed("u2", "also the glow")], "-Users-x-agent-hub", null);
    expect(notes).toEqual([
      { id: "u1", at: "2026-12-20T10:00:00Z", project: "-Users-x-agent-hub", session: "s1", said: "looks broken and cramped", before: "the hall is done" },
      { id: "u2", at: "2026-12-20T10:00:00Z", project: "-Users-x-agent-hub", session: "s1", said: "also the glow", before: "" },
    ]);
  });

  it("leaves out crew runs, tool results, system text, meta lines and hand-backs", () => {
    const notes = notesOfLines(
      [
        typed("a", "crew run words", { entrypoint: "sdk-cli" }),
        JSON.stringify({ type: "user", uuid: "b", entrypoint: "cli", message: { content: [{ type: "tool_result", content: "ok" }] } }),
        typed("c", "<command-name>/clear</command-name>"),
        typed("d", "Caveat: meta", { isMeta: true }),
        typed("e", "[Subagent hexx] done"),
        typed("f", "from the terminal", { entrypoint: "cli" }),
      ],
      "p",
      null,
    );
    expect(notes.map((note) => note.id)).toEqual(["f"]);
  });

  it("drops plain go-aheads and caps the assistant's words at 400 letters", () => {
    expect(["ok", "Yes!", "commit push", "ok go."].every(isGoAhead)).toBe(true);
    expect(isGoAhead("ok but make it bigger")).toBe(false);
    const notes = notesOfLines([replied("x".repeat(900)), typed("u1", "make it bigger")], "p", null);
    expect(notes[0].before).toHaveLength(400);
  });

  it("skips lines too long to be typed, and broken lines, without stopping", () => {
    const notes = notesOfLines([typed("long", `paste ${"y".repeat(20001)}`), "{not json", typed("u1", "short one")], "p", null);
    expect(notes.map((note) => note.id)).toEqual(["u1"]);
  });

  it("drops the whole chat when any line holds a skip word, even after notes were read", () => {
    const words = skipWordsOf("# Keani's list\n\nAcme Corp\nwidget\n");
    expect(notesOfLines([typed("u1", "fix the hall"), replied("about the WIDGET report")], "p", words)).toEqual([]);
    expect(notesOfLines([typed("u1", "fix the widgets")], "p", words)).toHaveLength(1);
    expect(skipWordsOf("\n# nothing yet\n")).toBeNull();
  });

  it("skips data-ops, Career and crew-school folders", () => {
    expect(isSkippedFolder("-Users-x-Projects-data-operations")).toBe(true);
    expect(isSkippedFolder("-Users-x-Career")).toBe(true);
    expect(isSkippedFolder("-Users-x-agent-hub-data-crew-school-hexx")).toBe(true);
    expect(isSkippedFolder("-Users-x-Projects-agent-hub")).toBe(false);
  });

  it("appends only notes it hasn't kept yet, keyed by message id", async () => {
    const root = mkdtempSync(join(tmpdir(), "chat-notes-"));
    roots.push(root);
    const claudeHome = join(root, "claude");
    const dataFolder = join(root, "data");
    mkdirSync(join(claudeHome, "projects", "-Users-x-hub"), { recursive: true });
    mkdirSync(join(claudeHome, "projects", "-Users-x-data-operations"), { recursive: true });
    writeFileSync(join(claudeHome, "projects", "-Users-x-hub", "s1.jsonl"), `${[replied("done"), typed("u1", "too dark"), typed("u2", "ok"), typed("u1", "too dark")].join("\n")}\n`);
    writeFileSync(join(claudeHome, "projects", "-Users-x-data-operations", "s2.jsonl"), `${typed("u3", "frozen words")}\n`);
    expect(await gatherChatNotes(claudeHome, dataFolder)).toEqual({ added: 1, total: 1 });
    writeFileSync(join(claudeHome, "projects", "-Users-x-hub", "s1.jsonl"), `${[typed("u1", "too dark"), typed("u4", "and the door")].join("\n")}\n`);
    expect(await gatherChatNotes(claudeHome, dataFolder)).toEqual({ added: 1, total: 2 });
    const kept = readFileSync(join(dataFolder, "training", "notes.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).id);
    expect(kept).toEqual(["u1", "u4"]);
  });
});
