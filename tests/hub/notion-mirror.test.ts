import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mirrorArgsOf, mirrorMarkdownOf, mirrorPageOf } from "../../scripts/crew/notion-mirror";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));
function hubData(): string {
  const folder = mkdtempSync(join(tmpdir(), "crew-mirror-"));
  folders.push(folder);
  return folder;
}

describe("the Notion mirror of the crew library", () => {
  it("says plainly when a member hasn't learned anything, never filler", () => {
    const data = hubData();
    mkdirSync(join(data, "crew-school", "jig"), { recursive: true });
    expect(mirrorMarkdownOf(join(data, "crew-school"), "jig")).toBe("Nothing learned yet.");
    expect(mirrorMarkdownOf(join(data, "crew-school"), "nobody")).toBe("Nothing learned yet.");
  });

  it("shows the real entries newest first and lists what they made", () => {
    const data = hubData();
    const shelf = join(data, "crew-school", "benjamin");
    mkdirSync(join(shelf, "creations", "charges"), { recursive: true });
    writeFileSync(join(shelf, "learned.md"), "## 2026-12-14 old\n\nFirst thing.\n\n## 2026-12-15 new\n\nSecond thing.\nHelps the operation: yes.\n");
    writeFileSync(join(shelf, "creations", "charges", "checklist.md"), "# check");
    const page = mirrorMarkdownOf(join(data, "crew-school"), "benjamin");
    expect(page.indexOf("Second thing.")).toBeLessThan(page.indexOf("First thing."));
    expect(page).toContain("Helps the operation: yes.");
    expect(page).toContain("- `creations/charges/checklist.md`");
  });

  it("finds each member's page in the local file and only allows the one Notion edit tool", () => {
    const data = hubData();
    expect(mirrorPageOf(data, "benjamin")).toBeNull();
    writeFileSync(join(data, "crew-notion.json"), JSON.stringify({ pages: { benjamin: "page-1" } }));
    expect(mirrorPageOf(data, "benjamin")).toBe("page-1");
    expect(mirrorPageOf(data, "jig")).toBeNull();
    const args = mirrorArgsOf("page-1", "Nothing learned yet.");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__claude_ai_Notion__notion-update-page");
    expect(args[1]).toContain("page-1");
  });
});
