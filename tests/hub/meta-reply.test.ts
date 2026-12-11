import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stepsOfPlan } from "../../lib/village/clipboard";
import { approvalRiskOf, isReadOnlyCommand } from "../../scripts/hub/approval-risk";
import { askOwner } from "../../scripts/hub/chat-approvals";
import { REMIND_AFTER_MS, remindersDueAt } from "../../scripts/hub/notices";
import { stepsLeftOf } from "../../scripts/hub/plan-brief";
import { approvalAskOf, liveReplyOf, replyEndOf } from "../../scripts/hub/talk-to-house";

// Step 65: what the approval card and the end-of-reply card are built from.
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

describe("the chip on an approval", () => {
  it("is the exact command, path or address Allow approves", () => {
    expect(approvalAskOf("Read", { file_path: `${HOUSE}/PLAN.md` }, HOUSE)).toEqual({ verb: "read", chip: "PLAN.md" });
    expect(approvalAskOf("Bash", { command: "git push origin main" }, HOUSE)).toEqual({ verb: "run", chip: "git push origin main" });
    expect(approvalAskOf("Grep", { pattern: "TODO", path: `${HOUSE}/src` }, HOUSE)).toEqual({ verb: "search src for", chip: "TODO" });
    expect(approvalAskOf("Bash", { command: "echo ‮evil" }, HOUSE).chip).toBe("echo ⟦U+202E⟧evil");
  });
});

describe("how a reply ended", () => {
  const assistant = (content: unknown[]) => JSON.stringify({ type: "assistant", message: { content } });
  const result = (isError: boolean) => JSON.stringify({ type: "result", is_error: isError });

  it("keeps the last step: the last tool with what it worked on, or the last line, whichever came later", () => {
    const tool = assistant([{ type: "text", text: "Looking." }, { type: "tool_use", name: "Edit", input: { file_path: "src/app.ts" } }]);
    expect(liveReplyOf([tool]).lastDone).toBe("Edit src/app.ts");
    expect(liveReplyOf([tool, assistant([{ type: "text", text: "Fixed it.\nTests pass." }])]).lastDone).toBe("Tests pass.");
    expect(liveReplyOf([]).lastDone).toBeNull();
  });

  it("gives the end card only for a stopped, timed-out or failed reply", () => {
    const live = (lines: string[]) => liveReplyOf([assistant([{ type: "tool_use", name: "Bash", input: { command: "npm test" } }]), ...lines]);
    const ended = { runId: "r", exitCode: null };
    expect(replyEndOf(live([]), null, false)).toBeNull();
    expect(replyEndOf(live([]), ended, false)).toEqual({ how: "stopped", lastDone: "Bash npm test", parallel: false });
    expect(replyEndOf(live([]), { ...ended, stopped: "timeout" }, true)).toEqual({ how: "timeout", lastDone: "Bash npm test", parallel: true });
    expect(replyEndOf(live([result(true)]), ended, false)).toMatchObject({ how: "finished" });
    expect(replyEndOf(live([result(false)]), ended, false)).toBeNull();
  });
});

describe("the steps a Parallel run would build", () => {
  it("counts every step not done yet", () => {
    const steps = stepsOfPlan("## Steps\n- [x] Step 1: one\n- [ ] Step 2: two\n- [ ] Step 3: three\n");
    expect(stepsLeftOf(steps)).toBe(2);
    expect(stepsLeftOf([])).toBe(0);
  });
});

describe("an approval nobody answers", () => {
  const made: string[] = [];
  afterEach(() => made.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));

  it("knocks again at 5 and 12 minutes", () => {
    expect(REMIND_AFTER_MS).toEqual([300_000, 720_000]);
    expect([0, 299_999, 300_000, 719_999, 720_000, 900_000].map((waited) => remindersDueAt(waited))).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it("posts the waiting notice again at each reminder, once each, and never answers by itself", async () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-hub-remind-"));
    made.push(folder);
    const notices = join(folder, "notices.txt");
    const notify = join(folder, "notify");
    writeFileSync(notify, `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(notices)}, "knock\\n");\n`);
    chmodSync(notify, 0o755);
    const place = { chatsFolder: folder, project: "kite-shop", runId: "r", agent: "jig", notice: [notify] };
    const clock = { timeoutMs: 400, checkEveryMs: 10, makeId: () => "11111111-2222-4333-8444-555555555555", now: () => new Date(), remindAfterMs: [100, 250] };
    expect(await askOwner(place, "Read", { file_path: "PLAN.md" }, clock)).toBe("timeout");
    await expect.poll(() => readFileSync(notices, "utf8").split("\n").filter(Boolean).length).toBe(3);
  });
});
