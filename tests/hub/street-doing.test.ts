import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clockJobNow, crewOutWordsOf, doingWordsOf, donePushOf } from "../../scripts/hub/phone-api";
import { houseRunOf } from "../../scripts/hub/talk-to-house";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));

function chatsFolder(): string {
  const root = mkdtempSync(join(tmpdir(), "street-doing-"));
  folders.push(root);
  mkdirSync(join(root, "chats"));
  return join(root, "chats");
}

describe("the street says what each crew is on", () => {
  it("names the steps a Parallel run is building", () => {
    expect(doingWordsOf(true, false, ["62", "64.10"])).toBe("building steps 62, 64.10");
    expect(doingWordsOf(true, false, ["7"])).toBe("building step 7");
    expect(doingWordsOf(true, false, [])).toBe("building");
  });

  it("shows a polish round, and nothing extra for a plain chat", () => {
    expect(doingWordsOf(false, true, [])).toBe("polishing a side copy");
    expect(doingWordsOf(false, false, [])).toBeNull();
  });

  it("puts the money crew and school on the road, never the health check", () => {
    expect(crewOutWordsOf({ kind: "script", script: "money:run" })).toBe("The money crew is out.");
    expect(crewOutWordsOf({ kind: "script", script: "crew:school" })).toBe("Crew school is in.");
    expect(crewOutWordsOf({ kind: "script", script: "crew:pulse" })).toBeNull();
    expect(crewOutWordsOf({ kind: "build", project: "boxcutter" })).toBeNull();
  });

  it("forgets a clock job whose process is gone", () => {
    const chats = chatsFolder();
    writeFileSync(join(chats, "..", "crew-clock.json"), JSON.stringify({ running: { job: { kind: "script", script: "money:run" }, startedAt: "", pid: 42 } }));
    expect(clockJobNow(chats, () => true)).toEqual({ kind: "script", script: "money:run" });
    expect(clockJobNow(chats, () => false)).toBeNull();
  });
});

describe("a ping when a run ends", () => {
  const run = { runId: "r1", startedAt: "2026-12-14T10:00:00.000Z", agent: "hexx", parallel: false, ended: { runId: "r1", exitCode: 0 } };

  it("says who finished and where", () => {
    expect(donePushOf("boxcutter", run)).toEqual({ title: "boxcutter: Hexx is done", body: "Tap to read the reply.", house: "boxcutter" });
    expect(donePushOf("boxcutter", { ...run, parallel: true }).title).toBe("boxcutter: The build is done");
  });

  it("says plainly when it stopped or broke", () => {
    expect(donePushOf("demo-day", { ...run, ended: { runId: "r1", exitCode: null, stopped: "timeout" } }).title).toBe("demo-day: Hexx stopped");
    expect(donePushOf("demo-day", { ...run, ended: { runId: "r1", exitCode: 1 } }).title).toBe("demo-day: Hexx hit a problem");
  });

  it("reads the run from the two small notes, and only counts an ending that matches", () => {
    const chats = chatsFolder();
    expect(houseRunOf(chats, "boxcutter")).toBeNull();
    writeFileSync(join(chats, "boxcutter.started.json"), JSON.stringify({ runId: "r2", startedAt: "", pid: 1, agent: "parallel", message: "", linesBefore: 0, parallel: true }));
    writeFileSync(join(chats, "boxcutter.done.json"), JSON.stringify({ runId: "r1", exitCode: 0 }));
    expect(houseRunOf(chats, "boxcutter")).toMatchObject({ runId: "r2", parallel: true, ended: null });
    writeFileSync(join(chats, "boxcutter.done.json"), JSON.stringify({ runId: "r2", exitCode: 0 }));
    expect(houseRunOf(chats, "boxcutter")?.ended).toEqual({ runId: "r2", exitCode: 0 });
  });
});
