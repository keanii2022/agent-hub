import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { PHONE_PROJECT } from "../break-phone/boot";

// Break team C's made-up data: a school shelf, one waiting ask, and /api/classroom bodies to
// route in. Every line is invented and lives only in a test's temp folder.

const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";

export function seedSchool(root: string): void {
  const school = join(root, "data", "crew-school");
  const today = new Date().toISOString().slice(0, 10);
  const at = new Date().toISOString();
  const member = (agent: string, files: Record<string, string>) => {
    mkdirSync(join(school, agent, "creations"), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(school, agent, file), text);
  };
  member("sora", {
    "learned.md": `# sora\n\n## ${today} Quiet motion\nTitle: Quiet motion\nSource: a book.\n`,
    "goals.json": JSON.stringify([{ goal: "Ship a calm screen", kind: "my own growth", steps: 4, done: 2, updated: today }]),
    "used.jsonl": lines({ at, run: "run-sora-1", lesson: "Quiet motion", how: "Slowed it.", project: PHONE_PROJECT, result: "caught 2 jumpy screens" }),
  });
}

export function seedAsk(root: string, agent = "mars", id = "c-ask-1"): void {
  const store = openHubStore(join(root, "data", "hub.sqlite"));
  try {
    const added = store.addLines([
      {
        project: PHONE_PROJECT,
        agent,
        request: `POST-${id}`,
        step: "gate",
        status: "needs_human",
        when: new Date().toISOString(),
        demo: false,
        id,
        what: "Post the launch note?",
        choices: [
          { id: "approve", label: "Post it" },
          { id: "reject", label: "Not yet" },
        ],
        details: { title: "Launch post", draft: "Kites are back for spring.", kind: "post" },
      },
    ]);
    if (!added.every((result) => result.ok)) throw new Error(`the invented ask was refused: ${JSON.stringify(added)}`);
  } finally {
    store.close();
  }
}

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
const exams = (verdict: string, runs: number) => ({
  verdict,
  comparedOn: runs > 0 ? { checks: "v1", model: "haiku" } : null,
  series: runs > 0 ? [{ checks: "v1", model: "haiku", runs: Array.from({ length: runs }, (_, n) => ({ at: iso(9 - n), score: 0.5, passed: 3, total: 6 })), verdict }] : [],
});

export type Member = Record<string, unknown> & { name: string };

export function memberOf(name: string, extra: Record<string, unknown> = {}): Member {
  return {
    name,
    level: 2,
    provenUses: 5,
    levelStartsAt: 4,
    nextLevelAt: 9,
    goals: [{ id: "calm", goal: "Ship a calm screen", kind: "for Keani", steps: 4, done: 2, proof: [{ at: iso(0.2), goal: "calm", kind: "creation", ref: "creations/five-second-test", note: "x" }, { at: iso(3), goal: "calm", kind: "use", ref: "run-1", note: "x" }] }],
    exams: exams("better", 3),
    thenVsNow: [{ at: iso(0.5), newer: "creations/five-second-test", older: "creations/ux-laws", winner: "newer", why: "The newer piece reads clearly at a glance.", model: "haiku", judge: "jig" }],
    judgeTrusted: true,
    stage: { name: "Pre-K", band: "Early", since: "2026-12-16T08:00:00.000Z" },
    tier: 2,
    checkpoint: { start: "2027-01-13", end: "2027-01-19", open: false },
    reportCard: { at: iso(0.1), window: { name: "Window 1", start: "2026-12-16T08:00:00.000Z", end: "2027-01-13T08:00:00.000Z" }, goals: [{ id: "calm", goal: "Ship a calm screen", mark: "developing", label: "developing", done: 2, steps: 4 }] },
    folder: "# Sora: lifelong folder\n\nRole: Designer. Level 2.\nStage: Pre-K (Early), since 2026-12-16.\n\n## Strengths\n- Newest work beat older work\n\n## Stage record (kept for life)\n\n### Pre-K (Early): 2026-12-16 to now\nBest piece: creations/five-second-test\n",
    ...extra,
  };
}

export function richClassroom(): Record<string, unknown> {
  return {
    crew: [memberOf("mello", { level: 1, provenUses: 2, levelStartsAt: 1, nextLevelAt: 4 }), memberOf("sora")],
    conference: { window: "window-1", at: iso(0.1), text: "Mello is in Pre-K. As our Reviewer, they're at level 1.\n\nSora is in Pre-K. As our Designer, they're at level 2. Next goal: Ship a calm screen, 2 of 4 steps done." },
  };
}
