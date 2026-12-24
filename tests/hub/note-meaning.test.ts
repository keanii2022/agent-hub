import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addCrewNote, notebookBlockOf, notebookFolderOf, readAheadForSearch, searchCrewNotes, searchLogOf } from "../../scripts/hub/crew-notebook";
import { NOTES_READ_AT_ONCE, localReaderOf, modelFolderOf, neverWaitForMeaning, notesLeftToRead, type MeaningReader } from "../../scripts/hub/note-meaning";

// A pretend model: each subject is one number, so texts about the same subject mean the same.
const SUBJECTS = [/phone|screen|simulator|handset/i, /bill|subscription|charged|money/i, /seat|chair|sitting/i];
function pretendReader(name = "pretend"): MeaningReader & { asked: string[][] } {
  const asked: string[][] = [];
  const read = (texts: readonly string[]) => (asked.push([...texts]), texts.map((text) => Float32Array.from([...SUBJECTS.map((subject) => (subject.test(text) ? 1 : 0)), 0.1])));
  return { name, asked, read, readAhead: async (texts) => read(texts) };
}

const folders: string[] = [];
function dataFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "note-meaning-"));
  folders.push(folder);
  return folder;
}
afterEach(() => {
  neverWaitForMeaning(false);
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const NOW = new Date("2026-12-24T12:00:00Z");
const note = (by: string, text: string, more: { keani?: "up"; at?: string } = {}) => ({ by, at: more.at ?? "2026-12-21T10:00:00.000Z", topic: "", from: "school", text, ...(more.keani === undefined ? {} : { keani: more.keani }) });
const phone = note("sora", "Check the simulator before anything ships.");
const bills = note("benjamin", "Flag a subscription that renews twice.");

describe("searching the notebook by meaning", () => {
  it("finds a note that shares no words with the question", () => {
    const data = dataFolder();
    addCrewNote(data, phone);
    addCrewNote(data, bills);
    const found = searchCrewNotes(data, { words: "why was I charged again yesterday" }, NOW, pretendReader());
    expect(found.map((each) => each.by)).toEqual(["benjamin"]);
    expect(searchCrewNotes(data, { words: "why was I charged again yesterday" }, NOW, null)).toEqual([]);
  });

  it("follows the files: a new, edited or deleted note counts on the next search", () => {
    const data = dataFolder();
    const reader = pretendReader();
    const name = addCrewNote(data, phone) as string;
    const find = (words: string) => searchCrewNotes(data, { words }, NOW, reader).map((each) => each.by);
    expect(find("somewhere comfy for sitting down")).toEqual([]);
    addCrewNote(data, note("hexx", "Keep a chair at 45 cm."));
    expect(find("somewhere comfy for sitting down")).toEqual(["hexx"]);

    const file = join(notebookFolderOf(data), name);
    writeFileSync(file, readFileSync(file, "utf8").replace("Check the simulator before anything ships.", "A seat needs a back."));
    expect(find("somewhere comfy for sitting down").sort()).toEqual(["hexx", "sora"]);
    expect(find("does it work on my handset today")).toEqual([]);

    rmSync(file);
    expect(find("somewhere comfy for sitting down")).toEqual(["hexx"]);
    expect(notesLeftToRead(notebookFolderOf(data))).toBe(0);
  });

  it("reads each note once, and a search a job repeats isn't read again", () => {
    const data = dataFolder();
    const reader = pretendReader();
    addCrewNote(data, phone);
    searchCrewNotes(data, { words: "designs every handset view", asker: "school: sora" }, NOW, reader);
    searchCrewNotes(data, { words: "designs every handset view", asker: "school: sora" }, NOW, reader);
    expect(reader.asked.map((texts) => texts.length)).toEqual([2]);
  });

  it("keeps nothing about a search that doesn't say who asked, like a private message", () => {
    const data = dataFolder();
    const reader = pretendReader();
    addCrewNote(data, phone);
    for (let times = 0; times < 2; times += 1) searchCrewNotes(data, { words: "designs every handset view" }, NOW, reader);
    expect(reader.asked.map((texts) => texts.length)).toEqual([2, 1]);
    expect(searchLogOf(data)).toEqual([]);
  });

  it("finds nothing when nothing fits, even when small words match", () => {
    const data = dataFolder();
    addCrewNote(data, phone);
    expect(searchCrewNotes(data, { words: "anything about volcanoes before lunch" }, NOW, pretendReader())).toEqual([]);
  });

  it("a one-word search still finds the word itself", () => {
    const data = dataFolder();
    addCrewNote(data, phone);
    addCrewNote(data, note("maya", "Give a Wilson range with every tally."));
    expect(searchCrewNotes(data, { words: "wilson" }, NOW, pretendReader()).map((each) => each.by)).toEqual(["maya"]);
  });

  it("puts a note Keani liked ahead of an equal match, and keeps by and notBy", () => {
    const data = dataFolder();
    addCrewNote(data, note("sora", "Look at the screen."));
    addCrewNote(data, note("mello", "Use the handset.", { keani: "up", at: "2026-12-01T10:00:00.000Z" }));
    const reader = pretendReader();
    const words = "will it work on my simulator";
    expect(searchCrewNotes(data, { words }, NOW, reader).map((each) => each.by)).toEqual(["mello", "sora"]);
    expect(searchCrewNotes(data, { words, notBy: "mello" }, NOW, reader).map((each) => each.by)).toEqual(["sora"]);
    expect(searchCrewNotes(data, { words, by: "mello" }, NOW, reader).map((each) => each.by)).toEqual(["mello"]);
  });

  it("never makes a run wait for a big pile of new notes: it reads some each time until all are read", () => {
    const data = dataFolder();
    const reader = pretendReader();
    for (let count = 0; count < NOTES_READ_AT_ONCE + 5; count += 1) addCrewNote(data, note("sora", `Phone lesson ${count}`));
    searchCrewNotes(data, { words: "does it work on my handset" }, NOW, reader);
    expect(notesLeftToRead(notebookFolderOf(data))).toBe(5);
    searchCrewNotes(data, { words: "does it work on my handset" }, NOW, reader);
    expect(notesLeftToRead(notebookFolderOf(data))).toBe(0);
  });

  it("starts over when the model changes", () => {
    const data = dataFolder();
    addCrewNote(data, phone);
    searchCrewNotes(data, { words: "does it work on my handset" }, NOW, pretendReader("one"));
    const next = pretendReader("two");
    expect(searchCrewNotes(data, { words: "does it work on my handset" }, NOW, next)).toHaveLength(1);
    expect(next.asked[0]).toHaveLength(2);
  });
});

describe("in the phone hub, which never stands still for a search", () => {
  it("uses what was read ahead, and keeps none of it on disk", async () => {
    const data = dataFolder();
    const reader = pretendReader();
    addCrewNote(data, phone);
    neverWaitForMeaning();
    const words = "my handset looks odd tonight";
    await readAheadForSearch(data, words, reader);
    expect(searchCrewNotes(data, { words }, NOW, reader).map((each) => each.by)).toEqual(["sora"]);
    expect(reader.asked).toHaveLength(1);
    neverWaitForMeaning(false);
    const later = pretendReader("pretend");
    await readAheadForSearch(data, words, later);
    expect(readFileSync(join(notebookFolderOf(data), "meaning.sqlite")).includes("handset looks odd")).toBe(false);
  });

  it("goes by words, without waiting, when nothing was read ahead", () => {
    const data = dataFolder();
    const reader = pretendReader();
    addCrewNote(data, phone);
    neverWaitForMeaning();
    expect(searchCrewNotes(data, { words: "simulator looks strange" }, NOW, reader)).toHaveLength(1);
    expect(reader.asked).toEqual([]);
  });

  it("a reader that fails ahead of time never stops the message", async () => {
    const data = dataFolder();
    addCrewNote(data, phone);
    neverWaitForMeaning();
    const failing: MeaningReader = { name: "f", read: () => null, readAhead: async () => { throw new Error("no"); } };
    await expect(readAheadForSearch(data, "simulator trouble again", failing)).resolves.toBeUndefined();
    expect(searchCrewNotes(data, { words: "simulator trouble again" }, NOW, failing)).toHaveLength(1);
  });
});

describe("without the model", () => {
  it("searches by words when there is no model, it can't read, or it breaks", () => {
    const data = dataFolder();
    addCrewNote(data, phone);
    expect(localReaderOf(data)).toBeNull();
    const broken: MeaningReader[] = [{ name: "a", read: () => null, readAhead: async () => null }, { name: "b", read: () => { throw new Error("no"); }, readAhead: async () => { throw new Error("no"); } }];
    for (const reader of [null, ...broken]) expect(searchCrewNotes(data, { words: "simulator" }, NOW, reader)).toHaveLength(1);
    expect(notebookBlockOf(data, { words: "simulator" })).toHaveLength(3);
    expect(readdirSync(notebookFolderOf(data)).filter((name) => name.endsWith(".md"))).toHaveLength(1);
  });

  it("a model folder with a broken model in it still gives word results", async () => {
    const data = dataFolder();
    addCrewNote(data, phone);
    mkdirSync(join(modelFolderOf(data), "onnx"), { recursive: true });
    writeFileSync(join(modelFolderOf(data), "onnx", "model_q4.onnx_data"), "");
    expect(localReaderOf(data)?.read(["hello"])).toBeNull();
    expect(await localReaderOf(data)?.readAhead(["hello"])).toBeNull();
    expect(searchCrewNotes(data, { words: "simulator" }, NOW)).toHaveLength(1);
  });
});
