import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lastRunWordsOf, newestRunPictureOf, runShowOf } from "../../scripts/hub/run-show";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pictureAt(folder: string, name: string, secondsAgo: number): void {
  const runs = join(folder, "docs", "screenshots", "runs");
  mkdirSync(runs, { recursive: true });
  const path = join(runs, name);
  writeFileSync(path, PNG);
  const at = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(path, at, at);
}

describe("what the last run built", () => {
  it("finds the newest run picture in the house or any of its worktrees", () => {
    const house = mkdtempSync(join(tmpdir(), "run-show-"));
    pictureAt(house, "old.png", 600);
    pictureAt(join(house, ".claude", "worktrees", "crew-hub"), "new.png", 10);
    writeFileSync(join(house, "docs", "screenshots", "runs", "notes.txt"), "not a picture");
    expect(newestRunPictureOf(house)?.name).toBe("new.png");
    expect(newestRunPictureOf(join(house, "missing"))).toBeNull();
  });

  it("reads the run's own last words as plain text, from whichever run ended last", () => {
    const chats = mkdtempSync(join(tmpdir(), "run-chats-"));
    writeFileSync(join(chats, "shop.stream.jsonl"), `${JSON.stringify({ type: "assistant" })}\n${JSON.stringify({ type: "result", result: "Built the **cart**, `npm test` passes." })}\n`);
    expect(lastRunWordsOf(chats, "shop")?.words).toBe("Built the cart, npm test passes.");
    expect(lastRunWordsOf(chats, "nobody")).toBeNull();
  });

  it("hands the phone the picture as a data link with its words", () => {
    const house = mkdtempSync(join(tmpdir(), "run-show-"));
    const chats = mkdtempSync(join(tmpdir(), "run-chats-"));
    pictureAt(house, "step-9.png", 5);
    const shown = runShowOf(chats, "shop", house);
    expect(shown.picture?.startsWith("data:image/png;base64,")).toBe(true);
    expect(shown.pictureName).toBe("step-9.png");
    expect(shown.words).toBeNull();
  });
});
