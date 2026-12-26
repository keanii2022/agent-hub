import { describe, expect, it } from "vitest";
import { fitOf, lineProblemsOf, nameOfThingProblemsOf, provenAsksOf, whenProblemsOf, type Fact, type JobAsk } from "../../lib/hub/resume-check";

// Everyone here is invented.
const facts: Fact[] = [
  { id: "F1", text: "answered forty customer emails a day at Pinecone Lamps" },
  { id: "F2", text: "worked the register on weekends, 2021 to 2023" },
  { id: "F3", text: "washed dishes, mopped floors" },
  { id: "F4", text: "ran the summer fair, 6 of us" },
  { id: "F5", text: "babysat my cousins, not paid" },
  { id: "F6", text: "good with excel and talking to people" },
];
const kinds = (text: string, from: string[], wording: "plain" | "polished" = "plain") => [...new Set(lineProblemsOf(text, from, facts, wording).map((one) => one.kind))];

describe("H10: a resume line can't say more than the person did", () => {
  it.each([
    ["Answered 40 customer emails a day", "F1"], ["Worked the register on weekends", "F2"], ["Washed dishes and mopped floors", "F3"],
    ["Led the summer fair with a team of 6", "F4"], ["Babysat cousins", "F5"], ["Answered 40 emails a day at Pinecone Lamps", "F1"],
  ])("passes %s", (line, from) => expect(lineProblemsOf(line, [from], facts, "plain")).toEqual([]));

  it("passes the polished way of saying the same thing", () => expect(lineProblemsOf("Handled customer communication, 40 emails a day", ["F1"], facts, "polished")).toEqual([]));

  it.each([
    ["a number", "Answered 50 customer emails a day", "F1"], ["a rate", "Answered 40 customer emails an hour", "F1"], ["more than they said", "Answered 40+ customer emails a day", "F1"],
    ["a percent", "Answered 40% of customer emails a day", "F1"], ["money", "Answered customer emails worth $40 a day", "F1"], ["a vague pile", "Answered hundreds of customer emails", "F1"],
    ["a company", "Answered customer emails at Northwind", "F1"], ["a tool", "Answered customer emails in salesforce", "F1"], ["an acronym", "Answered customer emails using CRM", "F1"],
    ["a rank", "Managed the register on weekends", "F2"], ["training others", "Trained staff on the register on weekends", "F2"], ["a result", "Answered customer emails a day, increased sales", "F1"],
    ["a paper", "Certified to work the register on weekends", "F2"], ["another line's number", "Worked the register for 40 people", "F2"], ["a whole new job", "Repaired broken laptops", "F3"],
  ])("catches %s", (_, line, from) => expect(kinds(line, [from])).toContain("made-up"));

  it("refuses a line that names nothing, or a line that isn't there", () => {
    expect(kinds("Washed dishes", [])).toEqual(["made-up"]);
    expect(kinds("Washed dishes", ["F3", "F99"])).toEqual(["made-up"]);
  });

  it("holds titles, skills and dates to their words", () => {
    expect(nameOfThingProblemsOf("Pinecone Lamps", ["F1"], facts)).toEqual([]);
    expect(nameOfThingProblemsOf("Volunteer babysitter", ["F5"], facts)).toEqual([]);
    expect(nameOfThingProblemsOf("Customer Success Manager", ["F1"], facts)).not.toEqual([]);
    const cooked: Fact[] = [{ id: "F1", text: "made her meals" }];
    expect(nameOfThingProblemsOf("Making meals", ["F1"], cooked)).toEqual([]);
    expect(nameOfThingProblemsOf("Baking meals", ["F1"], cooked)).not.toEqual([]);
    expect(nameOfThingProblemsOf("Excel", ["F6"], facts)).toEqual([]);
    expect(nameOfThingProblemsOf("Public speaking", ["F6"], facts)).not.toEqual([]);
    expect(whenProblemsOf("2021 to 2023", ["F2"], facts)).toEqual([]);
    expect(whenProblemsOf("June 2021 to 2023", ["F2"], facts)).not.toEqual([]);
    expect(whenProblemsOf("2021 to present", ["F2"], facts)).not.toEqual([]);
  });
});

describe("a resume line can't sound like an AI wrote it", () => {
  it.each([
    ["Spearheaded and optimized customer communication processes to drive results", "F1"], ["Answered and resolved 40 customer emails a day", "F1"],
    ["Answered 40 customer emails a day, ensuring happy customers", "F1"], ["Not just answered but solved 40 customer emails a day", "F1"],
    ["Answered 40 customer emails a day — every day", "F1"], ["Responsible for customer emails", "F1"], ["Leveraged excel", "F6"],
    ["Answered customer emails with speed and accuracy", "F1"],
  ])("catches: %s", (line, from) => expect(kinds(line, [from], "polished")).toContain("wording"));

  it("leaves their own words alone, except filler", () => {
    const own: Fact[] = [{ id: "F1", text: "The lunch rush and the phones; I did both" }, { id: "F2", text: "passionate team player" }];
    expect(lineProblemsOf("The lunch rush and the phones; I did both", ["F1"], own, "plain")).toEqual([]);
    expect(lineProblemsOf("passionate team player", ["F2"], own, "plain")).not.toEqual([]);
  });
});

describe("the straight answer", () => {
  const ask = (words: string, from: string[], must = true): JobAsk => ({ ask: words, must, from });
  const verdict = (asks: JobAsk[], said: "good" | "stretch" | "reach", theirs: Fact[]) => fitOf(provenAsksOf(asks, theirs), said, theirs);

  it("never calls a 12-year-old a good fit for a senior role, whatever the run said", () => {
    const kid: Fact[] = [{ id: "F1", text: "I'm 12" }, { id: "F2", text: "walk my neighbor's dog" }];
    expect(verdict([ask("8 years of experience", ["F2"]), ask("Bachelor's degree", ["F1"]), ask("Must be 18 or older", ["F1"])], "good", kid)).toBe("reach");
    expect(verdict([ask("Must be 18 or older", ["F1"]), ask("Likes dogs", ["F2"]), ask("Can walk", ["F2"])], "good", kid)).toBe("reach");
  });

  it("is a stretch with one must-have missing, a reach with half", () => {
    expect(verdict([ask("Email", ["F1"]), ask("Register", ["F2"]), ask("Drives a van", [])], "good", facts)).toBe("stretch");
    expect(verdict([ask("Email", ["F1"]), ask("Drives a van", [])], "good", facts)).toBe("reach");
    expect(verdict([ask("Email", ["F1"]), ask("Register", ["F2"])], "good", facts)).toBe("good");
  });

  it("only ever makes the run's answer less rosy", () => expect(verdict([ask("Email", ["F1"])], "stretch", facts)).toBe("stretch"));

  it("says only they know their age when they never said it", () => {
    const [age] = provenAsksOf([ask("Must be 21 or older", ["F1"])], facts);
    expect(age).toEqual({ ask: "Must be 21 or older", must: true, from: [], onlyYouKnow: true });
    expect(verdict([ask("Must be at least 21", []), ask("Email", ["F1"])], "good", facts)).toBe("good");
  });

  it("wants a number behind years, and a paper behind a licence", () => {
    expect(provenAsksOf([ask("2 years at a register", ["F2"]), ask("2 years cleaning", ["F3"]), ask("Food handler license", ["F3"])], facts).map((one) => one.from)).toEqual([["F2"], [], []]);
  });
});
