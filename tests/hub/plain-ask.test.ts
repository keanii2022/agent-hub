import { describe, expect, it } from "vitest";
import { plainAskOf, plainCommandOf } from "../../scripts/hub/plain-ask";

const FOLDER = "/Users/someone/Projects/kite";
const ask = (tool: string, input: Record<string, unknown>) => plainAskOf("Hexx", tool, input, FOLDER);

describe("the pop-up's plain line", () => {
  it("names files by what they are, never by path", () => {
    expect(ask("Read", { file_path: `${FOLDER}/PLAN.md` })).toBe("Hexx wants to read your plan");
    expect(ask("Edit", { file_path: `${FOLDER}/src/street.ts` })).toBe("Hexx wants to change a code file");
    expect(ask("Write", { file_path: `${FOLDER}/tests/street.test.ts` })).toBe("Hexx wants to write a test file");
    expect(ask("Read", { file_path: "/Users/someone/.ssh/config" })).toBe("Hexx wants to read a file outside this project");
    expect(ask("Read", { file_path: `${FOLDER}/.env.local` })).toBe("Hexx wants to read a secrets file");
  });

  it("says what a command does, with no command text or flags", () => {
    expect(ask("Bash", { command: "rm tests/a.test.ts tests/b.test.ts tests/c.test.ts" })).toBe("Hexx wants to delete 3 files");
    expect(ask("Bash", { command: "rm -rf dist" })).toBe("Hexx wants to delete a folder");
    expect(ask("Bash", { command: "npx vitest run --reporter=dot" })).toBe("Hexx wants to run the tests");
    expect(ask("Bash", { command: "git push origin main" })).toBe("Hexx wants to send code to GitHub");
    expect(ask("Bash", { command: "cd app && npm run build && npm test" })).toBe("Hexx wants to build the project and run the tests");
    expect(plainCommandOf("git add -A && git commit -m x && git push && open .")).toBe("get changes ready to save, then 3 more steps");
    expect(plainCommandOf("frobnicate --hard")).toBe("run a command");
  });

  it("covers searches, the web and connected tools", () => {
    expect(ask("Grep", { pattern: "TODO\\(.*\\)" })).toBe("Hexx wants to search the project's files");
    expect(ask("WebFetch", { url: "https://www.github.com/a/b?x=1" })).toBe("Hexx wants to open a page on github.com");
    expect(ask("WebSearch", { query: "pixel art house sprites" })).toBe('Hexx wants to look up "pixel art house sprites" online');
    expect(ask("mcp__9c5538bf-c49c__notion-search", {})).toBe("Hexx wants to use notion search");
    expect(ask("Mystery", {})).toBe("Hexx wants to use a tool");
  });
});
