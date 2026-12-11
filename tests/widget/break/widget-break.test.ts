import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { answerCommandFor, chatCommandFor, messageAsBase64, replyLinesOf, screenshotCommandsFor, sticksToNewest, turnLooksOf } from "../../../widget/chat.js";
import { afplayCommand } from "../../../widget/sounds.js";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A fake chat command that writes the words it got, so the widget's shell lines can really be run. */
function fakeCommand(): { command: string; argsSeen: () => string[]; root: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agent-hub-widget-break-")));
  folders.push(root);
  const out = join(root, "args.json");
  const program = join(root, "fake chat's cmd");
  writeFileSync(program, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)));\n`);
  chmodSync(program, 0o755);
  return { command: `'${program.replaceAll("'", `'\\''`)}'`, argsSeen: () => JSON.parse(readFileSync(out, "utf8")), root };
}

const decoded = (base64: string) => Buffer.from(base64, "base64").toString("utf8");
const wipe = ["rm", "-rf", "~"].join(" ");
const NASTY = [`$(touch PWNED) \`touch PWNED\` ; ${wipe} && echo 'x' "y" \\ | > < *`, "line\nbreak\r\nend", "שלום ‮evil‬ 🪁 é 漢字", "'", "''''", "-- --help"];

describe("the widget's shell lines, really run by /bin/sh", () => {
  for (const text of NASTY) {
    it(`send keeps ${JSON.stringify(text.slice(0, 18))} whole, and the project too`, () => {
      const fake = fakeCommand();
      execFileSync("/bin/sh", ["-c", chatCommandFor(fake.command, "send", text, text, "33333333-2222-4333-8444-555555555555")], { cwd: fake.root, stdio: "ignore" });
      const [what, project, message, shot] = fake.argsSeen();
      expect([what, project, decoded(message), shot]).toEqual(["send", text, text, "33333333-2222-4333-8444-555555555555"]);
      expect(() => readFileSync(join(fake.root, "PWNED"))).toThrow();
    });
  }

  it("answer and screenshot lines keep a nasty project and id as single words", () => {
    const fake = fakeCommand();
    execFileSync("/bin/sh", ["-c", answerCommandFor(fake.command, NASTY[0], "x'; touch PWNED; '", "allow")], { cwd: fake.root, stdio: "ignore" });
    expect(fake.argsSeen()).toEqual(["answer", NASTY[0], "x'; touch PWNED; '", "allow"]);
    const [line] = screenshotCommandsFor(fake.command, NASTY[0], "id", "AAAA");
    execFileSync("/bin/sh", ["-c", line], { cwd: fake.root, stdio: "ignore" });
    expect(fake.argsSeen()).toEqual(["screenshot", NASTY[0], "id", "0", "AAAA"]);
    expect(() => readFileSync(join(fake.root, "PWNED"))).toThrow();
  });

  it("afplay's line keeps a sounds folder with quotes and $() as one path", () => {
    const fake = fakeCommand();
    const folder = `${fake.root}/it's $(touch PWNED) "snd"`;
    const line = afplayCommand(folder, "reply", 0.5)!.replace("/usr/bin/afplay", fake.command).replace(" >/dev/null 2>&1 &", "");
    execFileSync("/bin/sh", ["-c", line], { cwd: fake.root, stdio: "ignore" });
    expect(fake.argsSeen()).toEqual(["-v", "0.5", `${folder}/reply.wav`]);
    expect(() => readFileSync(join(fake.root, "PWNED"))).toThrow();
    expect(afplayCommand(folder, "reply", 0)).toBeNull();
  });

  it("base64 of the message round-trips unicode, RTL and emoji", () => {
    for (const text of NASTY) expect(decoded(messageAsBase64(text))).toBe(text);
  });

  // BUG: the box has no length cap of its own (no maxLength, no check before run()). A
  // pasted 1 MB message becomes a ~1.4 MB shell line, over macOS's ARG_MAX (1 MB), so the
  // shell can't even start and the owner sees "can't reach the crew" instead of the hub's
  // "too long" (MESSAGE_LETTERS_AT_MOST = 4000 is only checked on the far side).
  it.fails("a 1 MB message never becomes a shell line the system can't run", () => {
    const line = chatCommandFor("chat", "send", "kite-shop", "a".repeat(1024 * 1024));
    expect(line.length).toBeLessThan(1024 * 1024);
  });
});

describe("reply markdown never becomes markup", () => {
  it("script tags, HTML and event handlers in every position stay plain text", () => {
    const lines = replyLinesOf("<script>alert(1)</script>\n- <img src=x onerror=alert(1)>\n**<iframe src=javascript:alert(1)>** `</code><svg onload=alert(1)>`\n[click](javascript:alert(1))");
    const kinds = new Set(lines.flatMap((line) => line.parts.map((part) => part.kind)));
    expect([...kinds].every((kind) => ["text", "bold", "code"].includes(kind))).toBe(true);
    expect(lines.flatMap((line) => line.parts.map((part) => part.text)).join("|")).toBe(
      "<script>alert(1)</script>|<img src=x onerror=alert(1)>|<iframe src=javascript:alert(1)>| |</code><svg onload=alert(1)>|[click](javascript:alert(1))",
    );
  });

  it("the panel's source never sets HTML from a string", () => {
    for (const file of ["chat.js", "sounds.js"]) {
      const source = readFileSync(join(import.meta.dirname, "..", "..", "..", "widget", file), "utf8");
      expect(source).not.toMatch(/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function\(/);
    }
  });

  it("a 1 MB line and a line of 100k unclosed marks split fast and whole", () => {
    const long = "word ".repeat(200_000);
    expect(replyLinesOf(long)).toEqual([{ bullet: false, parts: [{ kind: "text", text: long }] }]);
    const marks = "**a `b ".repeat(100_000);
    const started = performance.now();
    const [line] = replyLinesOf(marks);
    const back = line.parts.map((part) => (part.kind === "bold" ? `**${part.text}**` : part.kind === "code" ? `\`${part.text}\`` : part.text)).join("");
    expect(back === marks).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("Simplify / Elaborate chips", () => {
  const you = { who: "you" };
  const agent = { who: "agent" };

  it("only the very last agent reply carries them, never more than one", () => {
    const turns = [you, agent, you, agent, you, agent];
    const looks = turnLooksOf(turns, false);
    expect(looks.map((look) => look.latestReply)).toEqual([false, false, false, false, false, true]);
  });

  it("no agent reply, no chips; while running, the live reply is the latest (the panel hides chips then)", () => {
    expect(turnLooksOf([you, you], false).some((look) => look.latestReply)).toBe(false);
    expect(turnLooksOf([], false)).toEqual([]);
    const live = turnLooksOf([you, agent, you, agent], true);
    expect(live.at(-1)).toMatchObject({ live: true, latestReply: true });
  });

  it("after a reply that never said a word, the chips stay on the reply above the newest message", () => {
    // Holds as written ("the last reply of all"), but worth a look: Simplify there
    // asks about an answer to an older question while the newest one sits unanswered.
    const looks = turnLooksOf([you, agent, you], false);
    expect(looks.map((look) => look.latestReply)).toEqual([false, true, false]);
    expect(looks[1].age).toBe("older");
  });
});

describe("pinned-link scroll", () => {
  it("jumps to the newest turn the first time, when a link pins, or when already at the bottom", () => {
    expect(sticksToNewest({ firstShow: true, gapBeforePx: 5000, pinAppeared: false })).toBe(true);
    expect(sticksToNewest({ firstShow: false, gapBeforePx: 5000, pinAppeared: true })).toBe(true);
    expect(sticksToNewest({ firstShow: false, gapBeforePx: 24, pinAppeared: false })).toBe(true);
  });

  it("leaves someone reading older turns where they are", () => {
    expect(sticksToNewest({ firstShow: false, gapBeforePx: 25, pinAppeared: false })).toBe(false);
  });

  it("odd measurements (negative gap from overscroll, NaN before layout) don't throw", () => {
    expect(sticksToNewest({ firstShow: false, gapBeforePx: -40, pinAppeared: false })).toBe(true);
    expect(typeof sticksToNewest({ firstShow: false, gapBeforePx: Number.NaN, pinAppeared: false })).toBe("boolean");
  });
});
