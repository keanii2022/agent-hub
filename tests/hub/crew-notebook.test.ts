import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crewNotesTool } from "../../mcp/notebook-tool";
import type { HubTools } from "../../mcp/tools";
import { addCrewNote, notebookBlockOf, notebookFolderOf, noteOfFileText, searchCrewNotes, searchLogOf, searchWordsOf } from "../../scripts/hub/crew-notebook";

const folders: string[] = [];
function dataFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "crew-notebook-"));
  folders.push(folder);
  return folder;
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const sora = { by: "sora", at: "2026-12-21T10:00:00.000Z", topic: "phone layout", from: "Keani's chat", text: "Check the whole phone screen on the simulator before anything reaches Keani." };
const benjamin = { by: "benjamin", at: "2026-12-20T10:00:00.000Z", topic: "bills", from: "school", text: "Flag a subscription that bills twice in one month." };

describe("the crew notebook", () => {
  it("keeps each lesson as its own readable text file", () => {
    const data = dataFolder();
    const name = addCrewNote(data, sora);
    expect(name).toMatch(/^2026-12-21-sora-phone-layout-[0-9a-f]{8}\.md$/);
    const text = readFileSync(join(notebookFolderOf(data), name as string), "utf8");
    expect(text).toContain("by: sora");
    expect(noteOfFileText(text)).toEqual(sora);
  });

  it("keeps the same words from the same member once", () => {
    const data = dataFolder();
    addCrewNote(data, sora);
    addCrewNote(data, { ...sora, at: "2026-12-22T10:00:00.000Z", text: `  ${sora.text.toUpperCase()} ` });
    expect(readdirSync(notebookFolderOf(data)).filter((name) => name.endsWith(".md"))).toHaveLength(1);
  });

  it("keeps nothing without words or an author", () => {
    const data = dataFolder();
    expect(addCrewNote(data, { ...sora, text: "  " })).toBeNull();
    expect(addCrewNote(data, { ...sora, by: "" })).toBeNull();
  });

  it("finds the lesson that fits a job, from another member", () => {
    const data = dataFolder();
    addCrewNote(data, sora);
    addCrewNote(data, benjamin);
    const found = searchCrewNotes(data, { words: "Hexx builds the phone screen layout", notBy: "hexx" });
    expect(found.map((note) => note.by)).toEqual(["sora"]);
  });

  it("puts a note Keani liked ahead of an equal one", () => {
    const data = dataFolder();
    addCrewNote(data, { ...sora, by: "jig", text: "Test the phone layout on a small screen." });
    addCrewNote(data, { ...sora, by: "mello", keani: "up", text: "Test the phone layout on a big screen." });
    expect(searchCrewNotes(data, { words: "phone layout" })[0].by).toBe("mello");
  });

  it("follows the files: an edit by hand changes the search, a deleted file drops out", () => {
    const data = dataFolder();
    const name = addCrewNote(data, sora) as string;
    addCrewNote(data, benjamin);
    expect(searchCrewNotes(data, { words: "simulator" })).toHaveLength(1);
    const file = join(notebookFolderOf(data), name);
    writeFileSync(file, readFileSync(file, "utf8").replace("on the simulator", "on a real iPhone"));
    expect(searchCrewNotes(data, { words: "simulator" })).toHaveLength(0);
    expect(searchCrewNotes(data, { words: "iphone" })[0].text).toContain("on a real iPhone");
    rmSync(file);
    expect(searchCrewNotes(data, { words: "iphone" })).toHaveLength(0);
    expect(searchCrewNotes(data).map((note) => note.by)).toEqual(["benjamin"]);
  });

  it("with no words, gives the newest; filters by member", () => {
    const data = dataFolder();
    addCrewNote(data, benjamin);
    addCrewNote(data, sora);
    expect(searchCrewNotes(data).map((note) => note.by)).toEqual(["sora", "benjamin"]);
    expect(searchCrewNotes(data, { by: "benjamin" }).map((note) => note.by)).toEqual(["benjamin"]);
  });

  it("an empty or missing notebook finds nothing, and a file that isn't a note is skipped", () => {
    const data = dataFolder();
    expect(searchCrewNotes(data, { words: "phone" })).toEqual([]);
    addCrewNote(data, sora);
    writeFileSync(join(notebookFolderOf(data), "stray.md"), "just some words about the phone");
    expect(searchCrewNotes(data, { words: "phone" }).map((note) => note.by)).toEqual(["sora"]);
  });

  it("turns any question into safe search words", () => {
    expect(searchWordsOf(`what's "off" (phone)? AND/OR *`)).toBe('"what" OR "off" OR "phone" OR "and"');
    expect(searchWordsOf("?? !")).toBeNull();
  });

  it("gives a run's prompt a short block, or nothing", () => {
    const data = dataFolder();
    expect(notebookBlockOf(data, { words: "phone" })).toEqual([]);
    addCrewNote(data, { ...sora, keani: "up" });
    const block = notebookBlockOf(data, { words: "phone" });
    expect(block[0]).toMatch(/^From the crew notebook/);
    expect(block[1]).toBe("- [sora, 2026-12-21, phone layout] Check the whole phone screen on the simulator before anything reaches Keani. Keani liked this.");
  });
});

describe("the search log", () => {
  it("keeps who searched, the words and which notes came back, so word search can be judged later", () => {
    const data = dataFolder();
    const name = addCrewNote(data, sora) as string;
    searchCrewNotes(data, { words: "phone   screen", notBy: "hexx", asker: "school: hexx" }, new Date("2026-12-21T12:00:00Z"));
    searchCrewNotes(data, { words: "kayak", asker: "hall" }, new Date("2026-12-21T13:00:00Z"));
    expect(searchLogOf(data)).toEqual([
      { at: "2026-12-21T12:00:00.000Z", asker: "school: hexx", words: "phone screen", notBy: "hexx", found: [name] },
      { at: "2026-12-21T13:00:00.000Z", asker: "hall", words: "kayak", found: [] },
    ]);
  });

  it("logs nothing for a search that doesn't say who asked, and the log is never read as a note", () => {
    const data = dataFolder();
    addCrewNote(data, sora);
    searchCrewNotes(data, { words: "phone" });
    expect(searchLogOf(data)).toEqual([]);
    searchCrewNotes(data, { words: "phone", asker: "hall" });
    expect(searchCrewNotes(data, { words: "hall phone" })).toHaveLength(1);
  });

  it("a run's prompt block logs its search", () => {
    const data = dataFolder();
    addCrewNote(data, sora);
    notebookBlockOf(data, { words: "phone", asker: "house chat: agent-hub, sora" });
    expect(searchLogOf(data).map((entry) => entry.asker)).toEqual(["house chat: agent-hub, sora"]);
  });
});

describe("crew_notes, the hub server's tool", () => {
  const hubFor = (data: string) => ({ dataFolder: () => data, now: () => new Date("2026-12-21T12:00:00Z") }) as unknown as HubTools;

  it("lets any chat search the notebook", () => {
    const data = dataFolder();
    addCrewNote(data, sora);
    addCrewNote(data, benjamin);
    const answer = crewNotesTool.call(hubFor(data), { words: "double billing subscription" });
    expect(answer.refused).toBe(false);
    expect(searchLogOf(data)).toEqual([{ at: "2026-12-21T12:00:00.000Z", asker: "crew_notes", words: "double billing subscription", found: [expect.stringContaining("-benjamin-")] }]);
    expect(answer.text).toContain("[benjamin, 2026-12-20, bills]");
    expect(answer.text).not.toContain("sora");
  });

  it("says so when nothing fits", () => {
    const data = dataFolder();
    expect(crewNotesTool.call(hubFor(data), {}).text).toBe("The crew notebook is empty so far.");
    addCrewNote(data, sora);
    expect(crewNotesTool.call(hubFor(data), { words: "kayak" }).text).toBe("Nothing in the crew notebook fits that yet.");
  });
});
