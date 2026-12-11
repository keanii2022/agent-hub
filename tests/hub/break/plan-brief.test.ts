import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PLAN_BRIEF_LETTERS_AT_MOST, planBriefOf } from "../../../scripts/hub/plan-brief";
import { breakFolder, cleanBreakFolders } from "./break-desk";

afterEach(cleanBreakFolders);

function briefFor(text: string | Buffer): string {
  const folder = breakFolder();
  writeFileSync(join(folder, "PLAN.md"), text);
  return planBriefOf("kite-shop", folder);
}

const PLAN = ["# Plan", "", "### 1. Kites", "- **Status:** done", "", "### 2. Strings", "- **Status:** current", "- **Goal:** tie the strings.", "", "### 3. Tails", "- **Status:** not started", "First line."].join("\n");

describe("plan-brief on a weird PLAN.md", () => {
  it("no PLAN.md, an empty one, one with no steps and binary junk give nothing", () => {
    expect(planBriefOf("kite-shop", breakFolder())).toBe("");
    expect(briefFor("")).toBe("");
    expect(briefFor("# Notes\n\nJust thoughts.\n")).toBe("");
    expect(briefFor(Buffer.from([0, 255, 254, 1, 2, 3]))).toBe("");
  });

  it("CRLF line endings give the same brief as LF", () => {
    expect(briefFor(PLAN.replaceAll("\n", "\r\n"))).toBe(briefFor(PLAN));
  });

  it("a plan over 1 MB is left out (the reader's own limit), never read whole", () => {
    expect(briefFor(`${PLAN}\n${"z".repeat(1_000_001)}`)).toBe("");
  });

  it("a plan just under 1 MB stays under the cap and still names the current step", () => {
    const filler = Array.from({ length: 4000 }, (_, at) => `### ${at + 4}. Later ${at}\n- **Status:** not started\n${"x".repeat(200)}`).join("\n");
    const text = `${PLAN}\n${filler}`;
    expect(text.length).toBeGreaterThan(900_000);
    const brief = briefFor(text);
    expect(brief.length).toBeLessThanOrEqual(PLAN_BRIEF_LETTERS_AT_MOST);
    expect(brief).toContain("- Step 2: Strings");
    expect(brief).toContain("Goal: tie the strings.");
  });

  it("one 990 KB line under a step is cut, not pasted whole", () => {
    const brief = briefFor(`### 1. Big\n- **Status:** current\n- **Goal:** ${"y".repeat(990_000)}`);
    expect(brief.length).toBeLessThanOrEqual(PLAN_BRIEF_LETTERS_AT_MOST);
    expect(brief).toContain("…");
  });

  it("steps inside a code fence don't count", () => {
    expect(briefFor("```\n### 1. Fake\n- **Status:** current\n```\n")).toBe("");
  });
});
