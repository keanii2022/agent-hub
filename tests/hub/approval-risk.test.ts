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
});
