import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pageVersionOf } from "../../scripts/hub/phone-api";

const made: string[] = [];
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function pageFolders() {
  const root = mkdtempSync(join(tmpdir(), "page-version-"));
  made.push(root);
  const files = { phone: join(root, "phone"), widget: join(root, "widget"), village: join(root, "village") };
  for (const folder of Object.values(files)) mkdirSync(folder);
  return files;
}

describe("the page's version", () => {
  it("changes when a page file's contents change, nested ones too, and ignores files the page never loads", () => {
    const files = pageFolders();
    writeFileSync(join(files.phone, "phone.js"), "one");
    mkdirSync(join(files.village, "faces"));
    writeFileSync(join(files.village, "faces", "maya.png"), "face");
    const before = pageVersionOf(files);

    writeFileSync(join(files.widget, "notes.txt"), "not served");
    expect(pageVersionOf(files)).toBe(before);

    writeFileSync(join(files.village, "faces", "maya.png"), "face");
    utimesSync(join(files.village, "faces", "maya.png"), 9_000, 9_000);
    expect(pageVersionOf(files)).toBe(before);

    writeFileSync(join(files.village, "faces", "maya.png"), "new face");
    expect(pageVersionOf(files)).not.toBe(before);
  });

  it("still answers when a folder is missing", () => {
    expect(pageVersionOf({ phone: "/nowhere/phone", widget: "/nowhere/widget", village: "/nowhere/village" })).toMatch(/^[0-9a-f]{16}$/);
  });
});
