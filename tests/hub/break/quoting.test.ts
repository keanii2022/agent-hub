import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fullViewScript } from "../../../scripts/hub/talk-to-house";
import { noticeCommandOf, answeredWords, notifierFrom } from "../../../scripts/hub/notices";
import { breakFolder, cleanBreakFolders } from "./break-desk";

afterEach(cleanBreakFolders);

const SESSION = "11111111-2222-4333-8444-555555555555";

describe("the full view's shell script", () => {
  it("cds into a folder full of shell letters and runs nothing but claude", () => {
    const root = breakFolder();
    const marker = join(root, "PWNED");
    const folder = join(root, `it's $(touch ${marker}) \`touch ${marker}\` "q" ; & | \\ ${"‮"}漢`);
    mkdirSync(folder, { recursive: true });
    const bin = join(root, "bin");
    mkdirSync(bin);
    const out = join(root, "out.json");
    writeFileSync(join(bin, "claude"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));\n`);
    chmodSync(join(bin, "claude"), 0o755);
    const script = join(root, "view.command");
    writeFileSync(script, fullViewScript(folder, "hexx", SESSION, false));
    execFileSync("/bin/sh", [script], { env: { PATH: `${bin}:/usr/bin:/bin` }, stdio: "ignore" });
    expect(existsSync(marker)).toBe(false);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ cwd: folder, args: ["--agent", "hexx", "--resume", SESSION] });
  });

  it("refuses a session id or agent name that could carry shell", () => {
    expect(() => fullViewScript("/x", "hexx; id", SESSION, true)).toThrow();
    expect(() => fullViewScript("/x", "hexx", `${SESSION}; id`, true)).toThrow();
    expect(() => fullViewScript("/x", "$(id)", SESSION, true)).toThrow();
  });
});

/** An AppleScript string literal's contents, or null when the text isn't exactly one well-formed literal. */
function appleScriptLiteral(source: string): string | null {
  if (!source.startsWith('"')) return null;
  let text = "";
  for (let at = 1; at < source.length; at += 1) {
    const letter = source[at];
    if (letter === "\\") {
      text += source[at + 1];
      at += 1;
    } else if (letter === '"') return at === source.length - 1 ? text : null;
    else text += letter;
  }
  return null;
}

describe("the macOS notice (osascript, no shell)", () => {
  const nasty = [
    'kite" & (do shell script "touch /tmp/pwned") & "',
    "back\\slash \\\" end",
    "new\nline\r\nand tab\t",
    "שלום ‮evil 🪁 $(id) `id`",
  ];
  for (const project of nasty) {
    it(`keeps ${JSON.stringify(project.slice(0, 20))} inside one AppleScript string`, () => {
      const [program, flag, script] = noticeCommandOf("/fake/notify", answeredWords("Hexx", project));
      expect([program, flag]).toEqual(["/fake/notify", "-e"]);
      const match = /^display notification (.*) with title "agent-hub"$/s.exec(script);
      expect(match).not.toBeNull();
      expect(appleScriptLiteral(match![1])).toBe(`Hexx answered in ${project}`);
    });
  }

  it('HUB_NOTIFIER="" posts nothing, and any other value is the program, never a shell line', () => {
    expect(notifierFrom({ HUB_NOTIFIER: "" })).toBeNull();
    expect(notifierFrom({ HUB_NOTIFIER: "   " })).toBeNull();
    expect(noticeCommandOf("/x/notify; rm", "hi")[0]).toBe("/x/notify; rm");
  });
});
