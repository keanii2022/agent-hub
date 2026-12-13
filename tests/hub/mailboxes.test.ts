import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { markFetching, readLetter, readMailboxes, writeLetter } from "../../lib/hub/mailboxes";
import { letterOf } from "../../lib/village/mail";

const folders: string[] = [];
function freshFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-mail-"));
  folders.push(folder);
  return folder;
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const now = () => new Date();
const fetchingOf = (folder: string, project: string) => readMailboxes(folder, [project], now())[0]?.fetching;

describe("the bots out at a mailbox", () => {
  it("stay out until every round that sent them is back", () => {
    const folder = freshFolder();
    markFetching(folder, "boxcutter", true, 1);
    markFetching(folder, "boxcutter", true, 2);
    markFetching(folder, "boxcutter", false, 1);
    expect(fetchingOf(folder, "boxcutter")).toBe(true);
    markFetching(folder, "boxcutter", false, 2);
    expect(fetchingOf(folder, "boxcutter")).toBe(false);
  });

  it("at one house never count for a house whose name starts the same", () => {
    const folder = freshFolder();
    markFetching(folder, "demo.day", true, 1);
    expect(fetchingOf(folder, "demo")).toBe(false);
    expect(fetchingOf(folder, "demo.day")).toBe(true);
  });
});

describe("a letter on disk", () => {
  it("is read back whole, with nothing half-written left beside it", () => {
    const folder = freshFolder();
    const letter = letterOf("boxcutter", [], { what: "A site.", youCan: ["Open it"], cantYet: [] }, new Date("2026-12-12T00:00:00Z"));
    writeLetter(folder, letter);
    expect(readLetter(folder, "boxcutter")).toEqual(letter);
    expect(readdirSync(folder).filter((name) => name.endsWith(".writing"))).toEqual([]);
  });
});
