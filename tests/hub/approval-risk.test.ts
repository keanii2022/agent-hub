import { describe, expect, it } from "vitest";
import { approvalRiskOf, isReadOnlyCommand } from "../../scripts/hub/approval-risk";

// Step 65's rules, brought over with scripts/hub/approval-risk.ts for the phone card (step 61e).
const HOUSE = "/p/kite-shop";

describe("how risky an approval is", () => {
  it("calls looking read-only, edits in the house a change, and anything past the house risky", () => {
    expect(approvalRiskOf("Read", { file_path: "/etc/hosts" }, HOUSE)).toBe("read");
    expect(approvalRiskOf("Grep", { pattern: "TODO" }, HOUSE)).toBe("read");
    expect(approvalRiskOf("Edit", { file_path: `${HOUSE}/src/app.ts` }, HOUSE)).toBe("change");
    expect(approvalRiskOf("Write", { file_path: "notes.md" }, HOUSE)).toBe("change");
    expect(approvalRiskOf("Write", { file_path: "/Users/someone/.zshrc" }, HOUSE)).toBe("risky");
    expect(approvalRiskOf("Write", { file_path: "../other/PLAN.md" }, HOUSE)).toBe("risky");
    expect(approvalRiskOf("Write", {}, HOUSE)).toBe("risky");
    expect(approvalRiskOf("mcp__drive__delete_file", { id: "1" }, HOUSE)).toBe("risky");
    expect(approvalRiskOf("WebFetch", { url: "https://example.com" }, HOUSE)).toBe("change");
  });

  it("calls a shell command read-only only when every part only looks", () => {
    for (const command of ["git status", "ls -la && git log --oneline -3", "cat PLAN.md | head -5", "find . -name '*.ts'"]) {
      expect(isReadOnlyCommand(command)).toBe(true);
      expect(approvalRiskOf("Bash", { command }, HOUSE)).toBe("read");
    }
    for (const command of ["git push", "rm -rf build", "ls; rm x", "echo hi > PLAN.md", "cat $(which node)", "npm install left-pad", "find . -delete", "git branch -D old", "ls & rm x"]) {
      expect(isReadOnlyCommand(command)).toBe(false);
      expect(approvalRiskOf("Bash", { command }, HOUSE)).toBe("risky");
    }
    expect(approvalRiskOf("Bash", {}, HOUSE)).toBe("risky");
  });

  it("a looking command with a flag that writes a file or runs a program is not read-only", () => {
    for (const command of [
      "sort -o PLAN.md PLAN.md",
      "sort -uo PLAN.md notes.md",
      "sort --output=PLAN.md notes.md",
      "uniq notes.md PLAN.md",
      "tree -o PLAN.md",
      "git diff --output=PLAN.md",
      "git log --output=PLAN.md",
      "find . -fls PLAN.md",
      "find . -okdir rm {} ;",
      "rg --pre ./run.sh TODO",
      "file -C -m magic",
    ]) {
      expect(isReadOnlyCommand(command), command).toBe(false);
    }
    for (const command of ["sort -u notes.md", "uniq -c notes.md", "tree -L 2", "git diff --stat", "rg TODO src", "file PLAN.md", "git log --oneline"]) {
      expect(isReadOnlyCommand(command), command).toBe(true);
    }
  });

  it("looking at keys or passwords is risky, by a tool or a command", () => {
    for (const command of ["cat .env", "cat ~/.ssh/id_rsa", "head -3 config/.env.local", "grep TOKEN /p/kite-shop/.env", "cat certs/server.pem", "cat ~/.aws/credentials"]) {
      expect(approvalRiskOf("Bash", { command }, HOUSE), command).toBe("risky");
    }
    expect(approvalRiskOf("Read", { file_path: "/Users/someone/.ssh/id_ed25519" }, HOUSE)).toBe("risky");
    expect(approvalRiskOf("Read", { file_path: `${HOUSE}/.env` }, HOUSE)).toBe("risky");
    expect(approvalRiskOf("Grep", { pattern: "KEY", path: `${HOUSE}/.env.production` }, HOUSE)).toBe("risky");
    expect(approvalRiskOf("Read", { file_path: `${HOUSE}/.env.example` }, HOUSE)).toBe("read");
    expect(approvalRiskOf("Read", { file_path: `${HOUSE}/src/environment.ts` }, HOUSE)).toBe("read");
    expect(approvalRiskOf("Grep", { pattern: "credentials", path: `${HOUSE}/src` }, HOUSE)).toBe("read");
    expect(approvalRiskOf("Bash", { command: "cat src/keyboard.ts" }, HOUSE)).toBe("read");
  });
});
