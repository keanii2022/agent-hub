import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stepsBeforeLater } from "../../lib/hub/plans-on-disk";
import { tickTool, type PlanToolHub } from "../../mcp/plan-tools";
import { plainAskOf, plainCommandOf } from "../../scripts/hub/plain-ask";
import { planBriefFrom } from "../../scripts/hub/plan-brief";

// Break round 2026-12-15: each test here shows a real bug found by odd input.

const FOLDER = "/Users/someone/Projects/bakery";

describe("plain-ask: the pop-up line says what a command really does", () => {
  it("rm -R and rm --recursive delete a folder, not one file", () => {
    expect(plainCommandOf("rm -R build")).toBe("delete a folder");
    expect(plainCommandOf("rm --recursive build")).toBe("delete a folder");
  });

  it("installing a test or lint package is installing, not running the tests", () => {
    expect(plainCommandOf("npm install vitest")).toBe("install packages");
    expect(plainCommandOf("npm uninstall eslint")).toBe("remove packages");
  });

  it("sed -i.bak and find -delete change files, they don't just look", () => {
    expect(plainCommandOf("sed -i.bak 's/a/b/' notes.txt")).toBe("change text in files");
    expect(plainCommandOf("find . -name '*.log' -delete")).not.toBe("look through files");
  });

  it("sudo is never dropped without a word", () => {
    expect(plainCommandOf("sudo rm -rf build")).toBe("delete a folder as this Mac's admin");
    expect(plainCommandOf("git -c user.name=x commit -m hi")).toBe("save a commit");
    expect(plainCommandOf("find . -name '*.ts'")).toBe("look through files");
  });

  it("git -C <folder> push still says it sends code to GitHub", () => {
    expect(plainCommandOf("git -C ../other push --force")).toBe("send code to GitHub");
  });

  it("a relative path that climbs out of the project is called outside it", () => {
    expect(plainAskOf("Jig", "Read", { file_path: "../other-project/PLAN.md" }, FOLDER)).toBe(
      "Jig wants to read your plan outside this project",
    );
  });

  it("a WebFetch of a file:// URL never says 'open a page on' with no host", () => {
    expect(plainAskOf("Jig", "WebFetch", { url: "file:///etc/passwd" }, FOLDER)).not.toMatch(/on $/);
  });

  it("a long search cut at 49 letters never leaves half an emoji", () => {
    const line = plainAskOf("Jig", "WebSearch", { query: `${"a".repeat(48)}😀 more words here` }, FOLDER);
    expect(line).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe("plan-brief: a step's goal line", () => {
  const steps = [{ number: "1", name: "Oven", state: "current" }] as Parameters<typeof planBriefFrom>[1];

  it("a 'Goals:' line keeps its first word whole", () => {
    const text = "## Steps\n\n### Step 1: Oven\n**Status:** current\n**Goals:** bake bread daily\n";
    expect(planBriefFrom(text, steps)).toContain("Goal: bake bread daily");
  });

  it("a body line that only starts with 'Scope' isn't cut as if it were the Scope line", () => {
    const text = "## Steps\n\n### Step 1: Oven\n**Status:** current\nScoped work: heat the oven\n";
    expect(planBriefFrom(text, steps)).toContain("Goal: Scoped work: heat the oven");
  });
});

describe("tick: undo given with the wrong type", () => {
  const PLAN = `# Bakery

## Steps

- [x] **Step 1: Oven**
  - **Status:** done
- [ ] **Step 2: Dough**
  - **Status:** current
`;
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  it("undo: \"true\" (a string) never ticks the step done instead", () => {
    const folder = mkdtempSync(join(tmpdir(), "hub-break-mcp-"));
    folders.push(folder);
    mkdirSync(join(folder, "bakery"));
    writeFileSync(join(folder, "bakery", "PLAN.md"), PLAN);
    const hub: PlanToolHub = { plans: () => ({ plansFolder: folder, hubFolder: folder }) };
    tickTool.call(hub, { project: "bakery", step: "2", undo: "true" });
    const states = stepsBeforeLater(readFileSync(join(folder, "bakery", "PLAN.md"), "utf8")).map((s) => `${s.number}:${s.state}`);
    expect(states).toEqual(["1:done", "2:current"]);
  });
});
