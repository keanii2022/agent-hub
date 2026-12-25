import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { donePushOf } from "../../scripts/hub/phone-api";
import { SHORT_LINE_LETTERS_AT_MOST, shortOf } from "../../scripts/hub/reply-short";
import { linesOf, turnsOfSession } from "../../scripts/hub/talk-to-house";

const saved = linesOf(readFileSync(join(__dirname, "../fixtures/house-chat/parallel-session.jsonl"), "utf8"));

describe("the house chat's feed (step 125)", () => {
  const turns = turnsOfSession(saved);

  it("shows only the owner's words and the crew's replies, never the harness's notes", () => {
    expect(turns.map((turn) => turn.who)).toEqual(["you", "agent", "you", "agent"]);
    const said = turns.map((turn) => turn.text).join("\n");
    for (const noise of ["When this command is invoked", "task-notification", "Subagent hand-back", "system-reminder", "opened PLAN.md"]) {
      expect(said).not.toContain(noise);
    }
  });

  it("keeps the owner's own message whole, with the reminder the harness folded in taken out", () => {
    expect(turns[0].text).toBe("/parallel");
    expect(turns[2].text).toBe("ok nice, why is the icon blurry?");
  });

  it("keeps the crew's whole reply as one turn", () => {
    expect(turns[1].text).toContain("Wave 1: steps 31 and 32");
    expect(turns[1].text).toContain("Pushed: yes, parallel/lean-hub.");
  });
});

describe("a reply's short version", () => {
  const [, parallelReply, , iconReply] = turnsOfSession(saved).map((turn) => turn.text);

  it("is the wrap-up recap when the reply ends on one, two lines at most", () => {
    expect(shortOf(parallelReply)).toBe("Did: steps 31 and 32, the phone chat now folds long replies.\nLeft: step 33 needs your OK on the new icon.");
  });

  it("is the first sentence plus the closing question when there is no recap", () => {
    expect(shortOf(iconReply)).toBe("It's a 64px PNG scaled up to 180px on the Home Screen, so it smears.\nWant me to redo the splash screen the same way?");
  });

  it("is the reply itself, in plain words, when it is already short", () => {
    expect(shortOf("**Done.** Tests pass.")).toBe("Done. Tests pass.");
  });

  it("cuts a long line at a word, never mid-word", () => {
    const short = shortOf(`${"word ".repeat(60)}end. More after.\n\nAnd more.\n\nAnd more still.`);
    expect(short.length).toBeLessThanOrEqual(SHORT_LINE_LETTERS_AT_MOST);
    expect(short).toMatch(/word…$/);
  });

  it("is empty for a reply with no words", () => {
    expect(shortOf("```\nnpm test\n```")).toBe("");
  });
});

describe("the done buzz", () => {
  const run = { runId: "r1", startedAt: "2026-12-14T10:00:00.000Z", agent: "hexx", parallel: false, ended: { runId: "r1", exitCode: 0 } };

  it("carries the reply's short version", () => {
    expect(donePushOf("boxcutter", run, "Did: the icon.\nLeft: nothing.").body).toBe("Did: the icon.\nLeft: nothing.");
  });

  it("falls back to the old words when the reply said nothing", () => {
    expect(donePushOf("boxcutter", run, null).body).toBe("Tap to read the reply.");
  });
});
