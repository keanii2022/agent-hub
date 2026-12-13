import { describe, expect, it } from "vitest";
import { DENS, PERSONAS, SIGN_WORDS, aheadIn, eventsBetween, isTestCommand, kindOf, personalityOf, savesIn, testEventOf, toolOf } from "../../phone/crew-activity.js";

// Step 76b: what the crew is doing, from the reads the chat already polls.
type Ran = { id: string; command: string; failed: boolean | null };
type Read = { running: boolean; working: string | null; approvals: { id: string }[]; turns: { who: string }[]; status?: string | null; ran?: Ran | null };

const read = (extra: Partial<Read> = {}): Read => ({ running: false, working: null, approvals: [], turns: [], status: null, ...extra });
const busy = (extra: Partial<Read> = {}) => read({ running: true, ...extra });

describe("the kind of work", () => {
  it("reads the tool out of the working words", () => {
    expect(toolOf("Using Read")).toBe("Read");
    expect(toolOf("Thinking")).toBeNull();
    expect(toolOf(null)).toBeNull();
  });

  it("is idle at rest, and done only while the cheer shows", () => {
    expect(kindOf(read())).toBe("idle");
    expect(kindOf(read(), true)).toBe("done");
  });

  it("waits for the owner whenever an ask is up, whatever the tool", () => {
    expect(kindOf(busy({ working: "Using Bash", approvals: [{ id: "a" }] }))).toBe("waiting");
  });

  it("sorts tools into reading, typing and running", () => {
    for (const tool of ["Read", "Grep", "Glob", "WebFetch"]) expect(kindOf(busy({ working: `Using ${tool}` }))).toBe("reading");
    for (const tool of ["Edit", "Write", "MultiEdit"]) expect(kindOf(busy({ working: `Using ${tool}` }))).toBe("typing");
    for (const tool of ["Bash", "Task", "SomethingNew"]) expect(kindOf(busy({ working: `Using ${tool}` }))).toBe("running");
  });

  it("mulls between steps as reading, and writes the reply as typing", () => {
    expect(kindOf(busy({ working: "Thinking" }))).toBe("reading");
    expect(kindOf(busy({ working: null }))).toBe("typing");
  });
});

describe("the status line's numbers", () => {
  it("counts all saves, commas and all", () => {
    expect(savesIn("Step 50 · pushed · server :3000 up · 2 saves today · day 40 · 1,234 saves total")).toBe(1234);
    expect(savesIn("Step 1 · 1 save total")).toBe(1);
    expect(savesIn("parallel · 3 working")).toBeNull();
    expect(savesIn(null)).toBeNull();
  });

  it("counts commits to push, zero once pushed, and can't tell without an upstream", () => {
    expect(aheadIn("Step 50 · 11 to push · no server")).toBe(11);
    expect(aheadIn("Step 50 · 2 changed · 3 to push · no server")).toBe(3);
    expect(aheadIn("Step 50 · pushed · no server")).toBe(0);
    expect(aheadIn("Step 50 · 2 changed · no server")).toBe(0);
    expect(aheadIn("Step 50 · 2 changed · not pushed yet · no server")).toBeNull();
    expect(aheadIn("no git · no server")).toBeNull();
    expect(aheadIn("parallel · 3 working")).toBeNull();
  });
});

describe("the one-off events", () => {
  it("has none on a house's first read", () => {
    expect(eventsBetween(null, busy({ working: "Using Edit", approvals: [{ id: "a" }] }))).toEqual([]);
  });

  it("tells a new tool once, not on every read that still uses it", () => {
    expect(eventsBetween(busy({ working: "Thinking" }), busy({ working: "Using Edit" }))).toEqual(["edit"]);
    expect(eventsBetween(busy({ working: "Using Grep" }), busy({ working: "Using Read" }))).toEqual(["read"]);
    expect(eventsBetween(busy({ working: null }), busy({ working: "Using Bash" }))).toEqual(["run"]);
    expect(eventsBetween(busy({ working: "Using Bash" }), busy({ working: "Using Bash" }))).toEqual([]);
    expect(eventsBetween(busy({ working: "Using Bash" }), busy({ working: "Thinking" }))).toEqual([]);
  });

  it("asks only when a new request appears", () => {
    const one = busy({ approvals: [{ id: "a" }] });
    expect(eventsBetween(busy(), one)).toEqual(["ask"]);
    expect(eventsBetween(one, one)).toEqual([]);
    expect(eventsBetween(one, busy({ approvals: [{ id: "a" }, { id: "b" }] }))).toEqual(["ask"]);
    expect(eventsBetween(one, busy())).toEqual([]);
  });

  it("replies when a turn ends", () => {
    expect(eventsBetween(busy(), read({ turns: [{ who: "agent" }] }))).toEqual(["reply"]);
    expect(eventsBetween(read(), read())).toEqual([]);
  });

  it("tells a test run passing or failing once, when its result comes back", () => {
    const test = (id: string, failed: boolean | null, command = "npx vitest run tests/hub") => busy({ ran: { id, command, failed } });
    expect(testEventOf(test("a", null), test("a", false))).toBe("test-pass");
    expect(testEventOf(test("a", null), test("a", true))).toBe("test-fail");
    expect(testEventOf(test("a", true), test("a", true))).toBeNull();
    expect(testEventOf(test("a", true), test("b", true))).toBe("test-fail");
    expect(testEventOf(busy(), test("a", null))).toBeNull();
    expect(testEventOf(busy(), test("a", true, "git status"))).toBeNull();
    expect(eventsBetween(test("a", null), test("a", false))).toEqual(["test-pass"]);
  });

  it("knows a test command when it sees one", () => {
    for (const command of ["npx vitest run", "npm test", "npm run test -- --watch=false", "pnpm test", "pytest -q", "npx playwright test e2e", "jest src", "cargo test"]) expect(isTestCommand(command)).toBe(true);
    for (const command of ["git commit -m 'test'", "ls tests", "npm run build", "cat latest.txt"]) expect(isTestCommand(command)).toBe(false);
  });

  it("commits once when the saves count goes up, and pushes when nothing is left to push", () => {
    const before = read({ status: "Step 5 · 1 to push · 9 saves total" });
    expect(eventsBetween(before, read({ status: "Step 5 · 2 to push · 10 saves total" }))).toEqual(["commit"]);
    expect(eventsBetween(before, read({ status: "Step 5 · pushed · 9 saves total" }))).toEqual(["push"]);
    expect(eventsBetween(before, read({ status: "parallel · 3 working" }))).toEqual([]);
    expect(eventsBetween(read({ status: "parallel · 3 working" }), read({ status: "Step 5 · pushed · 12 saves total" }))).toEqual([]);
  });
});

describe("each house's personality", () => {
  const NAMES = ["agent-hub", "approval-desk", "bakery", "rocket", "kite-shop", "garden", "library", "boxcutter", "data-operations", "a", "b", "c"];

  it("is the same every time for the same house", () => {
    for (const name of NAMES) expect(personalityOf(name)).toEqual(personalityOf(name));
  });

  it("picks a real den, persona and word, with the dead and flickering letters apart", () => {
    for (const name of NAMES) {
      const own = personalityOf(name);
      expect(DENS).toContain(own.den);
      expect(PERSONAS).toContain(own.persona);
      expect(SIGN_WORDS).toContain(own.sign);
      expect(own.dead).toBeLessThan(own.sign.length);
      expect(own.flicker).toBeLessThan(own.sign.length);
      expect(own.flicker).not.toBe(own.dead);
    }
  });

  it("spreads houses over several dens and personas", () => {
    expect(new Set(NAMES.map((name) => personalityOf(name).den)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(NAMES.map((name) => personalityOf(name).persona)).size).toBeGreaterThanOrEqual(3);
  });
});
