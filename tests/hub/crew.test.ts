import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crewAgentOf, crewLabelOf, crewOf, routeMessage } from "../../scripts/hub/crew";
import { writeInventedCrew } from "./crew-fixture";

const temporaryFolders: string[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-crew-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function inventedCrew() {
  const claudeHome = temporaryFolder();
  writeInventedCrew(claudeHome);
  return crewOf(claudeHome);
}

describe("the crew, read from the agents folder", () => {
  it("takes each agent's name, what the chat calls it, and its role from the description", () => {
    const crew = inventedCrew();
    expect(crew.map((agent) => agent.name)).toEqual(["benjamin", "big-bro", "carmina", "hexx", "jig", "mars", "maya", "mello", "neo", "sora"]);
    expect(crewLabelOf(crew, "hexx")).toBe("Hexx · builder");
    expect(crewLabelOf(crew, "carmina")).toBe("C · tester");
    expect(crewLabelOf(crew, "big-bro")).toBe("Big Bro · chief of staff");
    expect(crewLabelOf(crew, "gone")).toBe("Gone");
    expect(crew.find((agent) => agent.name === "mars")?.callNames).toEqual(["mars", "marina"]);
  });

  it("is empty with no agents folder, and skips files without a usable name", () => {
    expect(crewOf(join(temporaryFolder(), "nowhere"))).toEqual([]);
    expect(crewAgentOf({ description: "Nobody, the Ghost." })).toBeNull();
    expect(crewAgentOf({ name: "x; rm -rf ~" })).toBeNull();
    expect(crewAgentOf({ name: "plain" })).toMatchObject({ display: "Plain", role: "crew" });
  });
});

describe("who answers a message", () => {
  it("is the agent named at the start, by name or nickname", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "mello, review it")).toMatchObject({ agent: { name: "mello" }, how: "named" });
    expect(routeMessage(crew, "C, try to break the login")).toMatchObject({ agent: { name: "carmina" }, how: "named" });
    expect(routeMessage(crew, "Carmina can you look")).toMatchObject({ agent: { name: "carmina" }, how: "named" });
    expect(routeMessage(crew, "send Jig")).toMatchObject({ agent: { name: "jig" }, how: "named" });
    expect(routeMessage(crew, "big bro what's today")).toMatchObject({ agent: { name: "big-bro" }, how: "named" });
  });

  it("is an agent named further in, but never by a one-letter nickname there", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "can you ask Sora about the colors")).toMatchObject({ agent: { name: "sora" }, how: "named" });
    expect(routeMessage(crew, "build plan C for the login page")).toMatchObject({ agent: { name: "hexx" }, how: "matched" });
  });

  it("is the agent whose description fits the words", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "build the login page")).toMatchObject({ agent: { name: "hexx" }, how: "matched" });
    expect(routeMessage(crew, "is this plan any good")).toMatchObject({ agent: { name: "jig" }, how: "matched" });
    expect(routeMessage(crew, "write tests for the parser")).toMatchObject({ agent: { name: "carmina" }, how: "matched" });
    expect(routeMessage(crew, "how much did subscriptions cost")).toMatchObject({ agent: { name: "benjamin" }, how: "matched" });
  });

  it("is the builder when the words don't decide, with no model asked", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "hello there")).toMatchObject({ agent: { name: "hexx" }, how: "default" });
    expect(routeMessage(crew.filter((agent) => agent.name !== "hexx"), "hello there")).toMatchObject({ agent: { name: "benjamin" }, how: "default" });
    expect(routeMessage([], "hello there")).toBeNull();
  });
});

// Step 60: from a real chat, "test it on my phone, start a tunnel" went to C, and a follow-up lost its agent.
describe("who answers a follow-up", () => {
  it("is whoever answered last, when the message names nobody and fits nobody's job", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "so tell me what happened so i can fix it", { lastAgent: "carmina" })).toMatchObject({ agent: { name: "carmina" }, how: "followed" });
    expect(routeMessage(crew, "ok go on", { lastAgent: "sora" })).toMatchObject({ agent: { name: "sora" }, how: "followed" });
    expect(routeMessage(crew, "ok go on", { lastAgent: "gone-agent" })).toMatchObject({ agent: { name: "hexx" }, how: "default" });
  });

  it("goes elsewhere only when another agent is named or the words clearly fit another's job", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "mello, review it", { lastAgent: "hexx" })).toMatchObject({ agent: { name: "mello" }, how: "named" });
    expect(routeMessage(crew, "is this plan any good", { lastAgent: "hexx" })).toMatchObject({ agent: { name: "jig" }, how: "matched" });
  });

  it("sends phone, tunnel, server, restart, deploy and link work to the builder, even after another agent", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "ah so test it on my phone? Start a tunnel")).toMatchObject({ agent: { name: "hexx" }, how: "job" });
    for (const message of ["restart so i can test on my phone", "is the server up", "deployed yet?", "send me the link", "restarting it"]) {
      expect(routeMessage(crew, message, { lastAgent: "sora" })).toMatchObject({ agent: { name: "hexx" }, how: "job" });
    }
    expect(routeMessage(crew, "C, test it on my phone")).toMatchObject({ agent: { name: "carmina" }, how: "named" });
  });

  it("lets \"test\" alone move a message only when there is nobody to follow", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "now test it", { lastAgent: "hexx" })).toMatchObject({ agent: { name: "hexx" }, how: "followed" });
    expect(routeMessage(crew, "now test it")).toMatchObject({ agent: { name: "carmina" }, how: "matched" });
  });

  it("sends a screenshot with no words to Sora, and one that says it shows a bug to the builder", () => {
    const crew = inventedCrew();
    expect(routeMessage(crew, "", { hasScreenshot: true, lastAgent: "hexx" })).toMatchObject({ agent: { name: "sora" }, how: "job" });
    expect(routeMessage(crew, "broken", { hasScreenshot: true, lastAgent: "sora" })).toMatchObject({ agent: { name: "hexx" }, how: "job" });
    expect(routeMessage(crew, "this error again", { hasScreenshot: true })).toMatchObject({ agent: { name: "hexx" }, how: "job" });
    expect(routeMessage(crew, "what about this", { hasScreenshot: true, lastAgent: "jig" })).toMatchObject({ agent: { name: "jig" }, how: "followed" });
    expect(routeMessage(crew, "", { hasScreenshot: true })).toMatchObject({ agent: { name: "sora" } });
    expect(routeMessage(crew.filter((agent) => agent.name !== "sora"), "", { hasScreenshot: true })).toMatchObject({ agent: { name: "hexx" }, how: "default" });
  });
});
