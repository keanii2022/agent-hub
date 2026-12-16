import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ageWords, dataEntriesOf, dataMapOf, sizeWords, writeDataMap } from "../../scripts/hub/data-map";

describe("data map", () => {
  let folder: string;
  const now = new Date("2026-12-16T12:00:00Z");

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "data-map-"));
  });
  it("says sizes and ages in plain words", () => {
    expect(sizeWords(500)).toBe("500 B");
    expect(sizeWords(2048)).toBe("2 KB");
    expect(sizeWords(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(sizeWords(4 * 1024 ** 3)).toBe("4.0 GB");
    expect(ageWords(new Date(now.getTime() - 5 * 60000), now)).toBe("just now");
    expect(ageWords(new Date(now.getTime() - 3 * 3600000), now)).toBe("3 hours ago");
    expect(ageWords(new Date(now.getTime() - 5 * 86400000), now)).toBe("5 days ago");
  });

  it("lists files and folders with totals, skipping its own README and dotfiles", () => {
    writeFileSync(join(folder, "hub-log.jsonl"), "x".repeat(10));
    writeFileSync(join(folder, ".DS_Store"), "");
    writeFileSync(join(folder, "README.md"), "old");
    mkdirSync(join(folder, "chats", "inner"), { recursive: true });
    writeFileSync(join(folder, "chats", "a.json"), "12345");
    writeFileSync(join(folder, "chats", "inner", "b.json"), "123");
    symlinkSync(join(folder, "chats", "inner"), join(folder, "chats", "inner-again"));
    const entries = dataEntriesOf(folder);
    expect(entries.map((entry) => entry.name)).toEqual(["chats", "hub-log.jsonl"]);
    expect(entries[0]).toMatchObject({ folder: true, bytes: 8, files: 2 });
    expect(entries[1]).toMatchObject({ folder: false, bytes: 10, files: 1 });
  });

  it("explains known entries and flags unknown ones instead of hiding them", () => {
    const changed = new Date(now.getTime() - 2 * 86400000);
    const map = dataMapOf(
      [
        { name: "phone-token", folder: false, bytes: 44, files: 1, changed },
        { name: "mystery.bin", folder: false, bytes: 1, files: 1, changed },
        { name: "chats", folder: true, bytes: 2048, files: 3, changed },
      ],
      now,
    );
    expect(map).toContain("| phone-token | Secret:");
    expect(map).toContain("| mystery.bin | Not in the map yet");
    expect(map).toContain("| chats/ |");
    expect(map).toContain("2 KB in 3 files");
    expect(map).toContain("2 days ago");
    expect(map).toContain("3 things");
  });

  it("writes data/README.md into the folder it maps", () => {
    writeFileSync(join(folder, "pulses.json"), "[]");
    utimesSync(join(folder, "pulses.json"), now, now);
    const file = writeDataMap(folder, now);
    expect(file).toBe(join(folder, "README.md"));
    expect(readFileSync(file, "utf8")).toContain("| pulses.json | The last 84 pulse reports");
  });
});
