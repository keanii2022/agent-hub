import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { foldersOf, isInsideFolders } from "../../scripts/hub/folder-gate.mjs";
import { COMMAND_GATE_SCRIPT, folderGateSettingsOf } from "../../scripts/hub/folder-gate-settings";

function street() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gate-")));
  const real = join(root, "Agents", "house");
  mkdirSync(join(real, "docs"), { recursive: true });
  writeFileSync(join(real, "docs", "PLAN.md"), "# plan");
  symlinkSync(real, join(root, "house"));
  return { root, real, shortcut: join(root, "house") };
}

describe("the folder gate", () => {
  it("lets a session read and change its own folder, by its real path or its shortcut", () => {
    const { real, shortcut } = street();
    const folders = foldersOf([shortcut]);
    expect(isInsideFolders({ tool_name: "Read", tool_input: { file_path: join(real, "docs", "PLAN.md") } }, folders)).toBe(true);
    expect(isInsideFolders({ tool_name: "Edit", tool_input: { file_path: join(shortcut, "docs", "PLAN.md") } }, folders)).toBe(true);
    expect(isInsideFolders({ tool_name: "Write", tool_input: { file_path: join(real, "new", "file.ts") } }, folders)).toBe(true);
    expect(isInsideFolders({ tool_name: "Grep", tool_input: {}, cwd: real }, folders)).toBe(true);
  });

  it("leaves anything outside, keys files and git's insides to the normal ask", () => {
    const { root, real } = street();
    const folders = foldersOf([real]);
    expect(isInsideFolders({ tool_name: "Read", tool_input: { file_path: "/etc/hosts" } }, folders)).toBe(false);
    expect(isInsideFolders({ tool_name: "Read", tool_input: { file_path: join(real, "..", "..", "secret.txt") } }, folders)).toBe(false);
    expect(isInsideFolders({ tool_name: "Read", tool_input: { file_path: `${real}-other/x` } }, folders)).toBe(false);
    expect(isInsideFolders({ tool_name: "Read", tool_input: { file_path: join(real, ".env.local") } }, folders)).toBe(false);
    expect(isInsideFolders({ tool_name: "Edit", tool_input: { file_path: join(real, ".git", "config") } }, folders)).toBe(false);
    expect(isInsideFolders({ tool_name: "Bash", tool_input: { command: "ls" }, cwd: real }, folders)).toBe(false);
    expect(isInsideFolders({ tool_name: "Read", tool_input: { file_path: join(root, "x") } }, folders)).toBe(false);
  });

  it("read-only folders can be read but not changed", () => {
    const { real } = street();
    const folders = foldersOf(["--read", real]);
    expect(isInsideFolders({ tool_name: "Read", tool_input: { file_path: join(real, "docs", "PLAN.md") } }, folders)).toBe(true);
    expect(isInsideFolders({ tool_name: "Edit", tool_input: { file_path: join(real, "docs", "PLAN.md") } }, folders)).toBe(false);
  });

  it("the settings run the gate on file tools only", () => {
    const settings = JSON.parse(folderGateSettingsOf("/hub", ["/p/house"], ["/p/shots"]));
    const hook = settings.hooks.PreToolUse[0];
    expect(hook.matcher).not.toContain("Bash");
    expect(hook.hooks[0].command).toContain("'/hub/scripts/hub/folder-gate.mjs' '/p/house' '--read' '/p/shots'");
  });
});

describe("the command gate", () => {
  const ONLY = "node hub/posts.mjs ready kettle";
  const decide = (input: string) => JSON.parse(spawnSync(process.execPath, [join(process.cwd(), COMMAND_GATE_SCRIPT), ONLY], { input, encoding: "utf8" }).stdout).hookSpecificOutput.permissionDecision;
  const running = (command: string) => decide(JSON.stringify({ tool_name: "Bash", tool_input: { command } }));

  it("lets the one command through, and nothing around it or instead of it", () => {
    expect(running(ONLY)).toBe("allow");
    for (const other of ["git push", `${ONLY} && git push`, `${ONLY}; ls`, `${ONLY} > out.txt`, "node hub/posts.mjs ready other", ""]) expect(running(other)).toBe("deny");
    expect(decide("{oops")).toBe("deny");
  });

  it("holds a run with two commands to those two, and one with none to nothing", () => {
    const decideWith = (commands: string[], command: string) => JSON.parse(spawnSync(process.execPath, [join(process.cwd(), COMMAND_GATE_SCRIPT), ...commands], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), encoding: "utf8" }).stdout).hookSpecificOutput.permissionDecision;
    expect([ONLY, "node make.mjs", `${ONLY} && node make.mjs`, "make.mjs"].map((command) => decideWith([ONLY, "node make.mjs"], command))).toEqual(["allow", "allow", "deny", "deny"]);
    expect([decideWith([], ""), decideWith([""], "")]).toEqual(["deny", "deny"]);
  });
});
