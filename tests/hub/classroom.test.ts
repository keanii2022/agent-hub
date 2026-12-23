import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { answerWordsOf, classFileOf, classroomOf, classTestsOf, pickClassTest, startClassTest, withRender, type ClassroomDoors } from "../../scripts/hub/classroom";
import type { ChatDesk, ChatToLaunch } from "../../scripts/hub/talk-to-house";

// Fake runs only: the launcher records what it was asked and never starts claude or Blender.

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function world() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "classroom-")));
  roots.push(root);
  const chatsFolder = join(root, "data", "chats");
  const claudeHome = join(root, "claude-home");
  mkdirSync(join(claudeHome, "agents"), { recursive: true });
  mkdirSync(join(root, "data", "crew-school", "hexx"), { recursive: true });
  writeFileSync(join(claudeHome, "agents", "hexx.md"), "---\nname: hexx\nmodel: opus\n---\nYou are Hexx.\n");
  const launched: ChatToLaunch[] = [];
  let pid = 100;
  const desk = { chatsFolder, claudeHome, environment: {}, launch: (chat: ChatToLaunch) => (launched.push(chat), (pid += 1)), now: new Date("2026-12-20T10:00:00Z"), street: [], houses: [] } as unknown as ChatDesk;
  let ids = 0;
  const going = new Set<string>();
  const doors: ClassroomDoors = { makeId: () => `id-${(ids += 1)}`, coin: () => true, carrierOf: () => null, stillGoing: (run) => going.has(run.runId), blender: "/fake/blender" };
  return { root, chatsFolder, desk, launched, doors, going };
}

/** Ends a fake run the way the carrier does: its stream's closing words, then the done file. */
function finish(launched: ChatToLaunch, words: string) {
  writeFileSync(launched.streamFile, `${JSON.stringify({ type: "result", result: words })}\n`);
  writeFileSync(launched.doneFile, JSON.stringify({ runId: launched.runId, exitCode: 0 }));
}

describe("the classroom's tests", () => {
  it("seeds a Sora image test and a Hexx text test, each with an ask and Keani's question", () => {
    const tests = classTestsOf();
    expect(tests.map((test) => [test.agent, test.output])).toEqual([
      ["hexx", "text"],
      ["sora", "image"],
    ]);
    for (const test of tests) {
      expect(test.ask).not.toBe("");
      expect(test.question).toMatch(/\?$/);
    }
  });
});

describe("a blind A/B run", () => {
  it("starts the trained run as the agent and the blank copy without it, on the same model, each in its own folder", () => {
    const { desk, launched, doors, root } = world();
    expect(startClassTest(desk, "hall-glitching", doors)).toEqual({ started: true, match: "id-1" });
    expect(launched).toHaveLength(2);
    const [a, b] = launched;
    expect(a.command).toContain("--agent");
    expect(a.command[a.command.indexOf("--agent") + 1]).toBe("hexx");
    expect(b.command).not.toContain("--agent");
    for (const run of launched) {
      expect(run.command[run.command.indexOf("--model") + 1]).toBe("opus");
      expect(run.command).toContain("Bash");
      expect(run.folder.startsWith(join(root, "data", "classroom", "runs", "id-1"))).toBe(true);
      expect(run.command.at(-1)).toContain("the hall is also glitching out");
    }
    expect(a.folder).not.toBe(b.folder);
    // Only the trained run may read its shelf.
    expect(a.command[a.command.indexOf("--settings") + 1]).toContain("crew-school");
    expect(b.command[b.command.indexOf("--settings") + 1]).not.toContain("crew-school");
  });

  it("refuses a second test for the same person while one is out, and a test that doesn't exist", () => {
    const { desk, doors } = world();
    expect(startClassTest(desk, "nope", doors).started).toBe(false);
    startClassTest(desk, "hall-glitching", doors);
    expect(startClassTest(desk, "hall-glitching", doors)).toEqual({ started: false, reason: "Judge the last test first." });
  });

  it("lets someone else's test run while one waits, each judged on its own", () => {
    const { desk, launched, doors, chatsFolder } = world();
    startClassTest(desk, "hall-glitching", doors);
    const later = { ...desk, now: new Date("2026-12-20T11:00:00Z") };
    const sora = startClassTest(later, "hall-building", doors);
    expect(sora.started).toBe(true);
    for (const run of launched) finish(run, "done");
    const waiting = classroomOf(chatsFolder, doors).matches;
    expect(waiting.map((match) => match.agent)).toEqual(["sora", "hexx"]);
    const [, reveal] = pickClassTest(chatsFolder, waiting[1].id, "a", desk.now, doors) as [number, ReturnType<typeof classroomOf>];
    expect(reveal.matches.map((match) => [match.agent, match.trained])).toEqual([["hexx", "a"], ["sora", undefined]]);
  });

  it("never tells the page which run was trained until Keani picks, then reveals it and counts the score", () => {
    const { desk, launched, doors, going, chatsFolder } = world();
    startClassTest(desk, "hall-glitching", doors);
    going.add(launched[0].runId);
    going.add(launched[1].runId);
    const running = classroomOf(chatsFolder, doors).matches[0];
    expect(running.running).toBe(true);
    expect(running).not.toHaveProperty("trained");
    expect(pickClassTest(chatsFolder, "id-1", "a", desk.now, doors)[0]).toBe(409);

    finish(launched[0], "Hexx here. You mean the Hall flickers on the stage.\nUSED: rule | changed it\nLESSON: something");
    finish(launched[1], "I'd look at the hall.");
    const ready = classroomOf(chatsFolder, doors).matches[0];
    expect(ready.running).toBe(false);
    expect(ready.sides.a.text).toBe("Hexx here. You mean the Hall flickers on the stage.");
    expect(ready.sides.b.text).toBe("I'd look at the hall.");
    expect(JSON.stringify(ready)).not.toMatch(/trained|blank/);

    const [status, reveal] = pickClassTest(chatsFolder, "id-1", "a", desk.now, doors) as [number, ReturnType<typeof classroomOf>];
    expect(status).toBe(200);
    expect(reveal.matches[0]).toMatchObject({ pick: "a", trained: "a" });
    expect(reveal.score.find((row) => row.agent === "hexx")).toEqual({ agent: "hexx", trained: 1, blank: 0, bothBad: 0 });
    expect(pickClassTest(chatsFolder, "id-1", "b", desk.now, doors)[0]).toBe(409);
    expect(readFileSync(join(chatsFolder, "..", "classroom", "picks.jsonl"), "utf8")).toContain('"winner":"trained"');
    // Judged, it leaves the room for the next test.
    expect(classroomOf(chatsFolder, doors).matches).toEqual([]);
  });

  it("scores a pick of the blank run and both bad", () => {
    const { desk, launched, doors, chatsFolder } = world();
    startClassTest(desk, "hall-glitching", doors);
    finish(launched[0], "one");
    finish(launched[1], "two");
    pickClassTest(chatsFolder, "id-1", "b", desk.now, doors);
    startClassTest(desk, "hall-glitching", { ...doors, coin: () => false });
    pickClassTest(chatsFolder, "id-6", "both-bad", desk.now, doors);
    expect(classroomOf(chatsFolder, doors).score).toEqual([
      { agent: "hexx", trained: 0, blank: 1, bothBad: 1 },
      { agent: "sora", trained: 0, blank: 0, bothBad: 0 },
    ]);
  });

  it("renders an image test's model after the run, inside the carried command, and shows the picture and the object to turn", () => {
    const { desk, launched, doors, chatsFolder } = world();
    startClassTest(desk, "hall-building", doors);
    const [a] = launched;
    expect(a.command.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(a.command).toContain("/fake/blender");
    expect(a.command[a.command.indexOf("claude") + 1]).toBe("-p");
    expect(a.command.at(-1)).toContain("model.py");
    finish(launched[0], "made it");
    finish(launched[1], "made it");
    writeFileSync(join(a.folder, "render.png"), "png");
    expect(classroomOf(chatsFolder, doors).matches[0].sides.a.object).toBeNull();
    writeFileSync(join(a.folder, "object.glb"), "glb");
    const shown = classroomOf(chatsFolder, doors).matches[0];
    expect(shown.sides.a.image).toBe("/api/class-tests/id-1/a.png");
    expect(shown.sides.a.object).toBe("/api/class-tests/id-1/a.glb");
    expect(shown.sides.b).toMatchObject({ image: null, object: null, text: "Nothing came out of this run." });
    expect(classFileOf(chatsFolder, "id-1/a.png")).toEqual({ bytes: Buffer.from("png"), type: ".png" });
    expect(classFileOf(chatsFolder, "id-1/a.glb")).toEqual({ bytes: Buffer.from("glb"), type: ".glb" });
    expect(classFileOf(chatsFolder, "id-1/a.json")).toBeNull();
    expect(classFileOf(chatsFolder, "../id-1/a.png")).toBeNull();
    expect(classFileOf(chatsFolder, "id-1/b.png")).toBeNull();
  });
});

describe("the render wrapper", () => {
  it("passes claude's words through untouched after its own three", () => {
    const wrapped = withRender(["claude", "-p", "--", "a 'quoted' $ask"], "/b", "/r.py", "/l.log");
    expect(wrapped.slice(3)).toEqual(["sh", "/b", "/r.py", "/l.log", "claude", "-p", "--", "a 'quoted' $ask"]);
  });
});

describe("an answer as Keani reads it", () => {
  it("drops the shelf lines that would give the trained run away", () => {
    expect(answerWordsOf("plan\nUSED: x | y\n  LESSON: z")).toBe("plan");
  });
});
