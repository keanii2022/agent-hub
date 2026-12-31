import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lastClassWordsOf } from "../../phone/versions/stage/crew-words.js";
import { lastClassOf } from "../../scripts/crew/last-class";
import type { JobEndEntry } from "../../scripts/hub/job-ends";

const BEFORE = new Date("2026-12-27T10:00:00Z");
const CLASS_AT = "2026-12-28T10:00:05.000Z";
const AFTER = new Date("2026-12-28T10:08:00Z");
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function shelf(files: Record<string, [string, Date]>): string {
  const school = mkdtempSync(join(tmpdir(), "last-class-"));
  folders.push(school);
  for (const [path, [words, at]] of Object.entries(files)) {
    const file = join(school, "sora", path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, words);
    utimesSync(file, at, at);
  }
  return school;
}

const LOG = "## 2026-12-27 old\nTitle: Old one\nOld words.\n\n## 2026-12-28 one-lamp\nTitle: Light needs cause\n\nA scene reads real when each light has a source. I drew one lamp.\n\nSources:\n- https://example.com\n\nHelps the operation: calmer screens.\n";

describe("a member's last class (step 189)", () => {
  it("shows the lesson they wrote and what they made in it, not older work", () => {
    const school = shelf({ "learned.md": [LOG, AFTER], "creations/one-lamp/one-lamp.py": ["x", AFTER], "creations/one-lamp/one-lamp.png": ["x", AFTER], "creations/old/old-chair.svg": ["x", BEFORE] });
    const last = lastClassOf(school, "sora", CLASS_AT, null);
    expect(last).toEqual({ at: CLASS_AT, saved: true, title: "Light needs cause", learned: "A scene reads real when each light has a source. I drew one lamp.", made: ["one lamp"], why: null });
    expect(lastClassWordsOf(last)).toEqual({ title: "Light needs cause", lines: ["A scene reads real when each light has a source. I drew one lamp.", "Made: one lamp"], bad: false });
  });

  it("H10: a class that saved nothing says so, with why when the clock knows, and never shows the lesson before it", () => {
    const school = shelf({ "learned.md": [LOG, BEFORE] });
    const end: JobEndEntry = { at: AFTER.toISOString(), startedAt: "2026-12-28T10:00:00.000Z", job: { kind: "script", script: "crew:school", member: "sora" }, how: "failed", words: "Claude's limit ran out before it finished." };
    const last = lastClassOf(school, "sora", CLASS_AT, null, [end]);
    expect(last).toMatchObject({ saved: false, title: null, why: "Claude's limit ran out before it finished." });
    expect(lastClassWordsOf(last)).toEqual({ title: "Nothing saved", lines: ["Claude's limit ran out before it finished."], bad: true });
    expect(lastClassOf(school, "sora", CLASS_AT, null)).toMatchObject({ saved: false, why: null });
  });

  it("H10: stays quiet while that class is still going, and for someone who never had one", () => {
    const school = shelf({ "learned.md": [LOG, BEFORE] });
    expect(lastClassOf(school, "sora", CLASS_AT, "2026-12-28T10:00:00.000Z")).toBeNull();
    expect(lastClassOf(school, "sora", undefined, null)).toBeNull();
  });
});
