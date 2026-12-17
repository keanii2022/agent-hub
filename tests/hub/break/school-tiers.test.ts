// Break team B: school stages, tiers and IEP goals. Each `it.fails` is a real
// bug (docs/break-log/team-b.md); it flips to a failure once the bug is fixed.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addProof, saveGoalsRecounted, setTierByHand, tiersIn } from "../../../scripts/crew/goals";
import { tierIn } from "../../../scripts/crew/role-check";
import { principalCall, promotionOf, stageOf, startSchool } from "../../../scripts/crew/stages";

const roots: string[] = [];
const savedTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = savedTz;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function school(): string {
  const root = mkdtempSync(join(tmpdir(), "break-b-school-"));
  roots.push(root);
  return root;
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const NOW = new Date("2026-12-16T18:00:00Z");
const tierRecord = (tier: 1 | 2, extra: object = {}) => ({ tier, since: "2026-11-01T00:00:00.000Z", reason: "r", because: [], override: null, history: [{ at: "2026-11-01T00:00:00.000Z", from: null, to: tier, reason: "r", by: "hub" }], ...extra });

describe("B2: tiers.json with one stray comma", () => {
  it.fails("keeps every other member's tier record when Keani sets one member's tier", () => {
    const root = school();
    const good = JSON.stringify({ sora: tierRecord(2), mello: tierRecord(1) }, null, 2);
    // A hand edit that left a trailing comma.
    put(join(root, "tiers.json"), good.replace(/}\s*$/, ",}"));
    setTierByHand(root, "hexx", "2", "needs help", NOW);
    expect(readFileSync(join(root, "tiers.json"), "utf8")).toContain('"sora"');
  });
});

describe("B3: goals.json with a hand-edit typo", () => {
  it.fails("never rewrites a member's goals as an empty list", () => {
    const root = school();
    const folder = join(root, "hexx");
    const goals = JSON.stringify([{ id: "chair", goal: "Model a chair in Blender", kind: "learning", steps: 3, done: 0, updated: "2026-12-01" }], null, 2);
    put(join(folder, "goals.json"), goals.replace(/]\s*$/, ",]"));
    saveGoalsRecounted(folder, "hexx", null, undefined, NOW);
    expect(readFileSync(join(folder, "goals.json"), "utf8")).toContain("Model a chair in Blender");
  });
});

describe("B10: moving up checks the window end against a UTC day", () => {
  it.fails("lets a member promoted on the evening before a window's last day move up when that window ends (Los Angeles)", () => {
    process.env.TZ = "America/Los_Angeles";
    // Reached Kindergarten at 8pm on Jan 18 local, which is already Jan 19 in UTC; window 1 ends Jan 19.
    const stage = { name: "Kindergarten", band: "Early" as const, since: "2027-01-19T04:00:00.000Z" };
    const evidence = { windowEnded: "2027-01-19", goalsTotal: 1, goalsAtTarget: 1, barMet: "Test both edges", sharedRule: null };
    expect(promotionOf(stage, evidence, false)?.to.name).toBe("Grade 1");
  });
});

describe("B9: proof notes", () => {
  const proof = (note: string) => ({ at: "2026-12-16T18:00:00Z", goal: "bg", kind: "creation" as const, ref: "creations/bg", note });

  it.fails("accepts a plain fact that happens to use a 'praise' word", () => {
    const root = school();
    expect(addProof(join(root, "sora"), proof("Added a solid-color background to creations/bg."))).toBe(true);
  });

  it.fails("refuses a note that is only the link, with no fact about what was done", () => {
    const root = school();
    expect(addProof(join(root, "sora"), proof("creations/bg"))).toBe(false);
  });

  it.fails("refuses praise the word list misses", () => {
    const root = school();
    expect(addProof(join(root, "sora"), proof("Outstanding, brilliant work in creations/bg."))).toBe(false);
  });
});

describe("B18: crew:tier on a name that isn't on the crew", () => {
  it.fails("doesn't create a tier record for a typo and says the name is unknown", () => {
    const root = school();
    mkdirSync(join(root, "hexx"));
    const said = setTierByHand(root, "hexxx", "2", "", NOW);
    expect(tiersIn(root).hexxx).toBeUndefined();
    expect(said).toMatch(/no crew member|not on the crew|unknown/i);
  });
});

describe("B19: crew:stage has no undo", () => {
  it.fails("lets Keani take back an accidental 'up'", () => {
    const root = school();
    startSchool(root, "hexx", new Date("2026-12-01T00:00:00Z"), "Joined.");
    principalCall(root, "hexx", "up", "", NOW);
    expect(stageOf(root, "hexx")?.name).toBe("Kindergarten");
    principalCall(root, "hexx", "down", "typo, meant sora", NOW);
    expect(stageOf(root, "hexx")?.name).toBe("Pre-K");
  });
});

describe("B15: handing the tier back to auto", () => {
  it.fails("uses what the hub sees now, not the tier frozen weeks ago when Keani took over", () => {
    const root = school();
    const folder = join(root, "hexx");
    put(join(folder, "creations", "chair", "chair.md"), "A chair.");
    put(join(folder, "goals.json"), JSON.stringify([{ id: "chair", goal: "Model a chair", kind: "learning", steps: 1, done: 1, updated: "2026-10-02", baseline: 0, baselineAt: "2026-10-01", target: 1, due: "2026-12-24" }]));
    put(join(folder, "goal-proof.jsonl"), `${JSON.stringify({ at: "2026-10-02T09:00:00Z", goal: "chair", kind: "creation", ref: "creations/chair", note: "Made creations/chair." })}\n`);
    // The hub had them on tier 2 for this goal; Keani set tier 1 by hand on Nov 1. The goal has been on track for weeks since.
    put(join(root, "tiers.json"), JSON.stringify({ hexx: tierRecord(2, { because: ["goal:chair"], override: { tier: 1, at: "2026-11-01T00:00:00.000Z", why: "" } }) }));
    const said = setTierByHand(root, "hexx", "auto", "", NOW);
    expect(said).toContain("tier 1");
    expect(tierIn(root, "hexx")).toBe(1);
  });
});
