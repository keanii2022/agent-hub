import { afterEach, describe, expect, it } from "vitest";
import { crewOf, routeMessage, type CrewAgent } from "../../../scripts/hub/crew";
import { breakFolder, cleanBreakFolders } from "./break-desk";
import { writeInventedCrew } from "../crew-fixture";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

afterEach(cleanBreakFolders);

function crew(): CrewAgent[] {
  const home = breakFolder();
  writeInventedCrew(home);
  return crewOf(home);
}

const who = (team: CrewAgent[], message: string, context = {}) => routeMessage(team, message, context)?.agent.name ?? null;

describe("routeMessage edges that hold", () => {
  it("no crew answers nobody", () => {
    expect(routeMessage([], "hexx, hi")).toBeNull();
  });

  it("names win over everything, in any case, with @, hey or send in front", () => {
    const team = crew();
    expect(who(team, "MELLO review this server")).toBe("mello");
    expect(who(team, "@jig is this dumb?")).toBe("jig");
    expect(who(team, "hey   sora, colours?")).toBe("sora");
    expect(who(team, "send big bro my day")).toBe("big-bro");
    expect(who(team, "C, test this")).toBe("carmina");
  });

  it("a one-letter name in the middle doesn't call anyone", () => {
    const team = crew();
    expect(who(team, "go with plan C", { lastAgent: "jig" })).toBe("jig");
  });

  it("an empty, whitespace, unicode, RTL or regex-looking message never throws and lands somewhere sane", () => {
    const team = crew();
    for (const message of ["", "   ", "שלום ‮עולם", "🪁🪁🪁", ".*+?^${}()|[]\\", "a".repeat(4000), "\u0000\u0001"]) {
      const route = routeMessage(team, message);
      expect(route).not.toBeNull();
    }
    expect(who(team, "")).toBe("hexx");
  });

  it("a last agent that left the crew, or the Parallel key, is never followed", () => {
    const team = crew();
    expect(routeMessage(team, "and then?", { lastAgent: "ghost" })?.how).not.toBe("followed");
    expect(routeMessage(team, "and then?", { lastAgent: "parallel" })?.how).not.toBe("followed");
    expect(who(team, "and then?", { lastAgent: "neo" })).toBe("neo");
  });

  it("a screenshot with no words goes to the looker; with bug words to the builder", () => {
    const team = crew();
    expect(who(team, "", { hasScreenshot: true })).toBe("sora");
    expect(who(team, "it's broken", { hasScreenshot: true })).toBe("hexx");
  });

  it("a crew with no builder falls back to its first agent", () => {
    const team = crew().filter((agent) => agent.name !== "hexx");
    expect(who(team, "zzz")).toBe(team[0].name);
  });

  it("a broken agent file or one with a bad name is left out, not fatal", () => {
    const home = breakFolder();
    writeInventedCrew(home);
    writeFileSync(join(home, "agents", "bad.md"), "---\nname: ../evil\ndescription: Evil, the Hacker.\n---\n");
    writeFileSync(join(home, "agents", "empty.md"), "");
    writeFileSync(join(home, "agents", "crlf.md"), "---\r\nname: winny\r\ndescription: Winny, the Windows One.\r\n---\r\n");
    const team = crewOf(home);
    expect(team.map((agent) => agent.name)).not.toContain("../evil");
    expect(team.find((agent) => agent.name === "winny")?.display).toBe("Winny");
  });
});

describe("routeMessage edges that bite", () => {
  // BUG: "C" (Carmina's one-letter display) counts at the very start when followed by
  // anything but a letter or digit, so an apostrophe or "+" calls her: "c'mon hexx"
  // goes to the tester instead of the builder it names.
  it.fails("c'mon hexx goes to hexx", () => {
    expect(who(crew(), "c'mon hexx, fix the header")).toBe("hexx");
  });

  it.fails("C++ is a language, not the tester", () => {
    expect(who(crew(), "C++ or Rust for this?", { lastAgent: "maya" })).toBe("maya");
  });
});
