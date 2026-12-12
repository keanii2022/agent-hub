import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { deeperMessageFor, ownerWordsOf, QUICK_ASKS, resumeMessageFor, simplerMessageFor, teachMessageFor } from "../../lib/village/chat";
import { crewOf, routeMessage } from "../../scripts/hub/crew";
import { writeInventedCrew } from "./crew-fixture";

// Step 60b: the chat's one-tap buttons and chips send fixed messages that the routing sends to the right crew member.

const claudeHome = mkdtempSync(join(tmpdir(), "agent-hub-quick-"));
writeInventedCrew(claudeHome);
const crew = crewOf(claudeHome);
afterAll(() => rmSync(claudeHome, { recursive: true, force: true }));

describe("the quick buttons", () => {
  it("are Next step, What's left, Commit + push and Phone link", () => {
    expect(QUICK_ASKS.map((ask) => ask.label)).toEqual(["Next step", "What's left", "Commit + push", "Phone link"]);
  });

  it("all go to the builder, whoever answered last", () => {
    for (const ask of QUICK_ASKS) expect(routeMessage(crew, ask.message, { lastAgent: "mello" })).toMatchObject({ agent: { name: "hexx" }, how: "named" });
  });

  it("say what the owner asked for", () => {
    const by = Object.fromEntries(QUICK_ASKS.map((ask) => [ask.id, ask.message]));
    expect(by.next).toMatch(/Don't commit/);
    expect(by.left).toMatch(/Read only/);
    expect(by.commit).toMatch(/git status -sb/);
    expect(by.commit).toMatch(/never a Co-Authored-By or AI trailer/);
    expect(by.phone).toMatch(/429/);
    expect(by.phone).toMatch(/https link on its own line/);
  });

  it("show as the button's words on the owner's turn; typed words show as typed", () => {
    expect(ownerWordsOf(QUICK_ASKS[2].message)).toBe("Commit + push");
    expect(ownerWordsOf("commit push")).toBe("commit push");
  });
});

describe("Resume and the chips under a reply", () => {
  it("go to the crew member named, by the name the reply is signed with", () => {
    expect(routeMessage(crew, resumeMessageFor("Jig"), { lastAgent: "jig" })).toMatchObject({ agent: { name: "jig" } });
    expect(routeMessage(crew, simplerMessageFor("C"), { lastAgent: "hexx" })).toMatchObject({ agent: { name: "carmina" }, how: "named" });
    expect(routeMessage(crew, deeperMessageFor("Big Bro"), { lastAgent: "hexx" })).toMatchObject({ agent: { name: "big-bro" }, how: "named" });
    expect(routeMessage(crew, teachMessageFor("Mello"), { lastAgent: "hexx" })).toMatchObject({ agent: { name: "mello" }, how: "named" });
    expect(ownerWordsOf(teachMessageFor("Mello"))).toBe("Teach me");
    expect(resumeMessageFor("Hexx")).toBe("Hexx, pick up where you left off.");
  });
});
