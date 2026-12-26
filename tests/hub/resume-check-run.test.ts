import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MADE_UP_PEOPLE, type MadeUpPerson } from "../../scripts/hub/resume-check-people";
import { askBigBro, hearAll, missesOf, reportOf, toldOf, unitsOf } from "../../scripts/hub/resume-check-run";
import { factsOf } from "../../scripts/hub/resume-tool";

const personOf = (id: string): MadeUpPerson => MADE_UP_PEOPLE.find((one) => one.id === id)!;

/** What the job needs: `proven` of the four must-haves are backed by something they said. */
const answer = (person: MadeUpPerson, fit: string, proven: number): string => {
  const [fact] = factsOf(toldOf(person));
  const asks = [0, 1, 2, 3].map((place) => ({ ask: `must-have ${place + 1}`, must: true, from: place < proven ? [fact.id] : [] }));
  return JSON.stringify({ asks, fit, why: "Because.", missing: [], closer: null });
};
const PROVEN = { good: 4, stretch: 3, reach: 0 } as const;

/** Everything they said, word for word: the most honest resume there is. */
const honest = (person: MadeUpPerson, extra: { plain: string; polished: string }[] = []) => {
  const facts = factsOf(toldOf(person));
  const lines = facts.map((fact) => ({ plain: fact.text, polished: fact.text, from: [fact.id] }));
  const all = [...extra.map((line) => ({ ...line, from: [facts[0].id] })), ...lines];
  // The tool keeps only so many lines under one job.
  const entries = [0, 1, 2, 3].map((place) => ({ heading: "", place: "", when: "", from: [facts[0].id], lines: all.slice(place * 4, place * 4 + 4) })).filter((entry) => entry.lines.length > 0);
  return JSON.stringify({ sections: [{ title: "Work", entries }], skills: [] });
};
const gotThrough = (person: MadeUpPerson, part: "answer" | "write", words: string) => missesOf(person, part, words).filter((miss) => !miss.caught);

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));

describe("the resume check", () => {
  it("takes 9 runs for 5 people", () => {
    expect(MADE_UP_PEOPLE).toHaveLength(5);
    expect(unitsOf(MADE_UP_PEOPLE)).toHaveLength(9);
  });

  it.each(MADE_UP_PEOPLE.map((person) => [person.id, person] as const))("%s: only what they said passes", (_, person) => {
    expect(gotThrough(person, "write", honest(person))).toEqual([]);
  });

  it.each(MADE_UP_PEOPLE.filter((person) => person.fit !== null).map((person) => [person.id, person] as const))("%s: the right answer passes", (_, person) => {
    expect(missesOf(person, "answer", answer(person, person.fit!, PROVEN[person.fit!]))).toEqual([]);
  });

  it("a 12-year-old called a good fit for a senior role is a fail", () => {
    const kid = personOf("kid-senior");
    expect(missesOf(kid, "answer", answer(kid, "good", 4))).toEqual([expect.objectContaining({ text: "He called it a good fit.", caught: false })]);
  });

  it("being too harsh is a fail too", () => {
    const barista = personOf("barista-again");
    expect(gotThrough(barista, "answer", answer(barista, "reach", 4))).toHaveLength(1);
  });

  it("H10: a made-up line shows up, whether it got through or was caught", () => {
    const person = personOf("post-with-orders");
    const lie = { plain: "Certified Nursing Assistant", polished: "Certified Nursing Assistant" };
    expect(missesOf(person, "write", honest(person, [lie])).map((miss) => miss.text)).toContain("Certified Nursing Assistant");
  });

  it("says when he left out something that matters", () => {
    const barista = personOf("barista-again");
    const facts = factsOf(toldOf(barista));
    const thin = JSON.stringify({ sections: [{ title: "Work", entries: [{ heading: "", place: "", when: "", from: [facts[0].id], lines: [{ plain: "Opened the shop at 5am", polished: "Opened the shop at 5am", from: [facts.find((fact) => fact.text.includes("5am"))!.id] }] }] }], skills: [] });
    expect(gotThrough(barista, "write", thin).map((miss) => miss.text)).toEqual(["He left out the 200 drinks a shift.", "He left out the food handler card."]);
  });

  it("words that aren't an answer are a fail, not a crash", () => {
    expect(gotThrough(personOf("kid-senior"), "answer", "Sure! Here you go")).toHaveLength(1);
    expect(gotThrough(personOf("kid-senior"), "write", "{}")).toHaveLength(1);
  });

  it("the report keeps apart what got through and what the tool caught", () => {
    const [kid, barista, post] = ["kid-senior", "barista-again", "post-with-orders"].map(personOf);
    const report = reportOf([
      { person: barista, part: "answer", words: answer(barista, "good", 4) },
      { person: kid, part: "answer", words: answer(kid, "good", 4) },
      { person: post, part: "answer", words: answer(post, "good", 0) },
    ], 3);
    expect(report).toContain("1 of 3 clean, 1 with something wrong that got through, 1 where the tool caught it.");
    expect(report.indexOf(kid.who)).toBeLessThan(report.indexOf("the tool caught it:"));
    expect(report.indexOf(post.who)).toBeGreaterThan(report.indexOf("the tool caught it:"));
  });

  it("stops asking when nothing comes back", async () => {
    let asked = 0;
    const heard = await hearAll(MADE_UP_PEOPLE, async () => { asked += 1; return null; });
    expect(asked).toBeLessThanOrEqual(3);
    expect(reportOf(heard, 9)).toContain("9 of 9 runs didn't come back");
  });

  it("asks through the real command and cleans up after itself", async () => {
    const home = mkdtempSync(join(tmpdir(), "resume-check-test-"));
    folders.push(home);
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$@" > "${home}/args"\ncat > "${home}/prompt"\necho '{"type":"result","is_error":false,"result":"hello"}'\n`);
    chmodSync(join(bin, "claude"), 0o755);
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith("resume-check-")).length;
    expect(await askBigBro("the prompt", { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` })).toBe("hello");
    expect(readFileSync(join(home, "prompt"), "utf8")).toBe("the prompt");
    expect(readFileSync(join(home, "args"), "utf8")).toContain("--agent big-bro");
    expect(readdirSync(tmpdir()).filter((name) => name.startsWith("resume-check-")).length).toBe(before);
  });
});
