import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { chatTestIdOf, limitOf, sortChatNotes, verdictsOf, withChatLesson } from "../../scripts/hub/chat-lessons";
import { classTestsOf } from "../../scripts/hub/classroom";
import type { ChatNote } from "../../scripts/hub/chat-notes";
import type { CrewAgent } from "../../scripts/hub/crew";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const ids = new Set(["n1", "n2", "n3"]);
const agents = new Set(["sora", "hexx"]);
const reply = (result: unknown) => JSON.stringify({ type: "result", is_error: false, result: typeof result === "string" ? result : JSON.stringify(result) });

describe("reading the sort's reply", () => {
  it("takes each kind, fenced or not", () => {
    const notes = [
      { id: "n1", kind: "skip" },
      { id: "n2", kind: "lesson", agent: "sora", rule: "Check the whole screen on the simulator first." },
      { id: "n3", kind: "test", agent: "hexx", rule: "Ask what broke.", ask: "the hall is glitching", question: "Did it get what I meant?", output: "text" },
    ];
    expect(verdictsOf(reply({ notes }), ids, agents)).toEqual(notes);
    expect(verdictsOf(reply(`\`\`\`json\n${JSON.stringify({ notes: [{ id: "n1", kind: "orchestrator", rule: "Route screens to Sora." }] })}\n\`\`\``), ids, agents)).toEqual([{ id: "n1", kind: "orchestrator", rule: "Route screens to Sora." }]);
  });

  it("returns null for a reply that isn't one, so the batch waits", () => {
    expect(verdictsOf("not json", ids, agents)).toBeNull();
    expect(verdictsOf(reply("Here you go: {}"), ids, agents)).toBeNull();
    expect(verdictsOf(reply({ sorted: [] }), ids, agents)).toBeNull();
    expect(verdictsOf(JSON.stringify({ is_error: true, result: JSON.stringify({ notes: [] }) }), ids, agents)).toBeNull();
  });

  it("leaves out entries that don't check out: unknown ids or agents, empty rules, bad outputs, repeats", () => {
    const notes = [
      { id: "zz", kind: "skip" },
      { id: "n1", kind: "lesson", agent: "keani", rule: "x" },
      { id: "n2", kind: "lesson", agent: "sora", rule: "  " },
      { id: "n3", kind: "test", agent: "hexx", rule: "r", ask: "a", question: "q", output: "video" },
      { id: "n1", kind: "skip" },
      { id: "n1", kind: "orchestrator", rule: "second" },
    ];
    expect(verdictsOf(reply({ notes }), ids, agents)).toEqual([{ id: "n1", kind: "skip" }]);
  });
});

describe("filing lessons", () => {
  it("adds lines under the chats heading, making it once", () => {
    const once = withChatLesson("- old rule (lesson: x)\n", "- one");
    expect(once).toBe("- old rule (lesson: x)\n\n## From Keani's chats\n- one\n");
    expect(withChatLesson(once, "- two")).toBe("- old rule (lesson: x)\n\n## From Keani's chats\n- one\n- two\n");
    expect(withChatLesson("## From Keani's chats\n- one\n\n## Later\n- z\n", "- two")).toBe("## From Keani's chats\n- one\n- two\n\n## Later\n- z\n");
  });

  it("reads --limit, falling back to one batch", () => {
    expect(limitOf(["--limit", "5"])).toBe(5);
    expect(limitOf(["--limit", "nope"])).toBe(40);
    expect(limitOf([])).toBe(40);
  });

  it("sorts in batches, files each kind, and leaves a bad batch for the next run", () => {
    const root = mkdtempSync(join(tmpdir(), "chat-lessons-"));
    roots.push(root);
    const dataFolder = join(root, "data");
    const chatsFolder = join(dataFolder, "chats");
    mkdirSync(join(dataFolder, "training"), { recursive: true });
    const notes: ChatNote[] = Array.from({ length: 45 }, (_, at) => ({ id: `id-${at}`, at: "2026-12-20T09:00:00Z", project: "p", session: "s", said: `note ${at}`, before: "" }));
    writeFileSync(join(dataFolder, "training", "notes.jsonl"), notes.map((note) => `${JSON.stringify(note)}\n`).join(""));
    const crew = [{ name: "sora", description: "Sora, the designer." }, { name: "hexx", description: "Hexx, the builder." }] as CrewAgent[];
    const prompts: string[] = [];
    let calls = 0;
    const ask = (prompt: string) => {
      prompts.push(prompt);
      calls += 1;
      if (calls === 2) return "garbled";
      return reply({
        notes: [
          { id: "id-0", kind: "lesson", agent: "sora", rule: "Check the whole screen first." },
          { id: "id-1", kind: "orchestrator", rule: "Send screens to Sora." },
          { id: "id-2", kind: "test", agent: "hexx", rule: "Ask what broke.", ask: "the hall is glitching", question: "Did it get what I meant?", output: "text" },
          ...notes.slice(3, 40).map((note) => ({ id: note.id, kind: "skip" })),
        ],
      });
    };
    expect(sortChatNotes(dataFolder, chatsFolder, crew, 100, ask)).toEqual({ sorted: 40, left: 5 });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("day job");
    expect(prompts[0]).toContain("- sora: Sora, the designer.");
    expect(readFileSync(join(dataFolder, "crew-school", "sora", "candidates.md"), "utf8")).toBe("## From Keani's chats\n- Check the whole screen first. (from Keani's chat, 2026-12-20)\n");
    expect(readFileSync(join(dataFolder, "training", "orchestration.md"), "utf8")).toContain("- Send screens to Sora. (from Keani's chat, 2026-12-20)\n");
    expect(readFileSync(join(dataFolder, "crew-school", "hexx", "candidates.md"), "utf8")).toContain("- Ask what broke.");
    const tests = classTestsOf(join(root, "no-seeds"), join(dataFolder, "training", "tests"));
    expect(tests).toEqual([{ id: chatTestIdOf("id-2"), agent: "hexx", ask: "the hall is glitching", question: "Did it get what I meant?", output: "text", from: "Keani's chat 2026-12-20, note id-2", at: "2026-12-20T09:00:00Z" }]);

    // The next run asks only about what's left.
    const again: string[] = [];
    sortChatNotes(dataFolder, chatsFolder, crew, 100, (prompt) => (again.push(prompt), null));
    expect(again).toHaveLength(1);
    expect(again[0]).toContain('"id":"id-40"');
    expect(again[0]).not.toContain('"id":"id-0"');
    expect(existsSync(join(dataFolder, "crew-school", "mello"))).toBe(false);
  });
});

describe("the classroom's chat tests", () => {
  it("sit with the seeded ones, newest first per agent, and never take a seeded id", () => {
    const root = mkdtempSync(join(tmpdir(), "chat-tests-"));
    roots.push(root);
    const folder = join(root, "tests", "hexx");
    mkdirSync(folder, { recursive: true });
    const test = (id: string, at: string) => writeFileSync(join(folder, `${id}.json`), JSON.stringify({ id, agent: "hexx", ask: id, question: "q", output: "text", from: "chat", at }));
    test("chat-old", "2026-12-01T00:00:00Z");
    test("chat-new", "2026-12-19T00:00:00Z");
    test("hall-glitching", "2026-12-20T00:00:00Z");
    const shown = classTestsOf(undefined, join(root, "tests")).filter((each) => each.agent === "hexx");
    expect(shown.map((each) => each.id)).toEqual(["chat-new", "chat-old", "hall-glitching"]);
    expect(shown[2].from).not.toBe("chat");
  });
});
