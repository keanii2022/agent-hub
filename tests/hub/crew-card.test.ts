import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crewOf } from "../../scripts/hub/crew";
import { CARDS_DOC, CARD_GOAL_FROM, CARD_START, applyCrewCards, cardOwnerOf, crewCardsOf, fileWithCard, hallSelfOf, hallSelvesOf } from "../../scripts/hub/crew-card";
import { hallVoiceOf, reactToHallLine } from "../../scripts/hub/hall";
import { jobFileWithNotes } from "../../scripts/hub/send-back";
import { writeInventedCrew } from "./crew-fixture";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const DOC = readFileSync(CARDS_DOC, "utf8");
const folders: string[] = [];

function inventedHub() {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-cards-"));
  folders.push(root);
  const claudeHome = join(root, "claude-home");
  writeInventedCrew(claudeHome);
  const dataFolder = join(root, "data");
  for (const agent of crewOf(claudeHome)) mkdirSync(join(dataFolder, "crew-school", agent.name), { recursive: true });
  return { claudeHome, dataFolder };
}

const goalsOf = (dataFolder: string, agent: string) => JSON.parse(readFileSync(join(dataFolder, "crew-school", agent, "goals.json"), "utf8"));

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("crew cards (step 162)", () => {
  it("finds all ten of Keani's cards and the crew member each belongs to", () => {
    const { claudeHome } = inventedHub();
    const crew = crewOf(claudeHome);
    const cards = crewCardsOf(DOC);
    expect(cards).toHaveLength(10);
    expect(cards.map((card) => cardOwnerOf(card.heading, crew)?.name).sort()).toEqual(["benjamin", "big-bro", "carmina", "hexx", "jig", "mars", "maya", "mello", "neo", "sora"]);
  });

  it("keeps Keani's two changes: Big Bro has no nicknames, Sora's taste stays ongoing", () => {
    const cards = crewCardsOf(DOC);
    const bigBro = cards.find((card) => card.heading === "Big Bro")?.lines.join("\n") ?? "";
    expect(bigBro).not.toMatch(/Wrench|Trouble/);
    const sora = cards.find((card) => card.heading === "Sora")?.lines.join("\n") ?? "";
    expect(sora).toMatch(/every style/);
    expect(sora).not.toMatch(/Liquid Glass, game lobbies, liminal/);
  });

  it("writes each card into its owner's own file once, and redraws it in place on a second run", () => {
    const { claudeHome, dataFolder } = inventedHub();
    applyCrewCards(DOC, claudeHome, dataFolder, NOW);
    const applied = applyCrewCards(DOC, claudeHome, dataFolder, NOW);
    expect(applied.unmatched).toEqual([]);
    const hexx = readFileSync(join(claudeHome, "agents", "hexx.md"), "utf8");
    expect(hexx.split(CARD_START)).toHaveLength(2);
    expect(hexx).toContain("Few words, all action");
    expect(readFileSync(join(claudeHome, "agents", "maya.md"), "utf8")).not.toContain("Few words, all action");
  });

  it("puts the card right after the lessons block, leaving the rest of the file alone", () => {
    const file = "---\nname: hexx\n---\n\n# Hexx\n\n<!-- lessons:start -->\nrules\n<!-- lessons:end -->\n\n## Job\n- build\n";
    const drawn = fileWithCard(file, `${CARD_START}\n- card\n<!-- card:end -->`);
    expect(drawn.indexOf(CARD_START)).toBeGreaterThan(drawn.indexOf("<!-- lessons:end -->"));
    expect(drawn.indexOf(CARD_START)).toBeLessThan(drawn.indexOf("## Job"));
    expect(drawn.replace(/\n\n<!-- card:start -->\n- card\n<!-- card:end -->/, "")).toBe(file);
  });

  it("turns each card's Getting better at into one School goal, updated in place when the words change", () => {
    const { claudeHome, dataFolder } = inventedHub();
    const own = { id: "better-3d", goal: "Better 3D: model a real object", kind: "my own growth", steps: 7, done: 3, updated: "2026-12-16" };
    writeFileSync(join(dataFolder, "crew-school", "sora", "goals.json"), JSON.stringify([own]));
    applyCrewCards(DOC, claudeHome, dataFolder, NOW);
    const [goal] = goalsOf(dataFolder, "sora").filter((each: { from?: string }) => each.from === CARD_GOAL_FROM);
    expect(goal).toMatchObject({ kind: "my own growth", done: 0 });
    expect(goal.goal).toMatch(/every style/);
    writeFileSync(join(dataFolder, "crew-school", "sora", "goals.json"), JSON.stringify([own, { ...goal, done: 2 }]));
    applyCrewCards(DOC.replace("Being good at every style", "Being great at every style"), claudeHome, dataFolder, NOW);
    const after = goalsOf(dataFolder, "sora");
    expect(after).toHaveLength(2);
    expect(after[0]).toEqual(own);
    expect(after[1]).toMatchObject({ id: goal.id, done: 2 });
    expect(after[1].goal).toMatch(/great at every style/);
  });

  it("reads a member's card, proven rules and Keani's notes from their file, not the lessons block's own instructions", () => {
    const file = [
      "<!-- lessons:start -->",
      "## What I've learned",
      "Rules you've proven on real work.",
      "- Rule: test on a phone first",
      "<!-- lessons:end -->",
      `${CARD_START}`,
      "- **Sounds like:** Gleeful.",
      "<!-- card:end -->",
    ].join("\n");
    const self = hallSelfOf(jobFileWithNotes(file, ["2026-12-20 HOLD (hall): too long"]));
    expect(self).toEqual({ card: ["**Sounds like:** Gleeful."], rules: ["Rule: test on a phone first"], notes: ["2026-12-20 HOLD (hall): too long"] });
  });
});

describe("the Hall speaks each member from their own file (step 162)", () => {
  it("puts each member's own card under them in the room's prompt, read fresh from their file", () => {
    const { claudeHome, dataFolder } = inventedHub();
    applyCrewCards(DOC, claudeHome, dataFolder, NOW);
    const crew = crewOf(claudeHome);
    const voice = hallVoiceOf(crew, false, hallSelvesOf(claudeHome, crew));
    const hexxAt = voice.indexOf("@hexx:");
    const jigAt = voice.indexOf("@jig:");
    expect(voice.slice(hexxAt, jigAt)).toContain("Few words, all action");
    expect(voice.slice(hexxAt, jigAt)).not.toContain("receipts?");
    expect(voice).toContain("never flatten them into one shared voice");
  });

  it("drops the shared line on how everyone talks: each member's card decides that now", () => {
    expect(hallVoiceOf([])).not.toContain("Plain words, like texting friends.");
  });

  it("carries a note Keani gave a member into their part of the room's prompt", () => {
    const { claudeHome } = inventedHub();
    const file = join(claudeHome, "agents", "mars.md");
    writeFileSync(file, jobFileWithNotes(readFileSync(file, "utf8"), ["2026-12-20 HOLD (hall): less hype on small wins"]));
    const crew = crewOf(claudeHome);
    const voice = hallVoiceOf(crew, false, hallSelvesOf(claudeHome, crew));
    expect(voice.slice(voice.indexOf("@mars:"), voice.indexOf("@maya:"))).toContain("less hype on small wins");
  });
});

describe("Keani's reactions to a Hall line go back to that member (step 162)", () => {
  function deskOf() {
    const { claudeHome, dataFolder } = inventedHub();
    return { claudeHome, chatsFolder: join(dataFolder, "chats"), now: NOW };
  }

  it("a 👍 lands in that member's own file and nobody else's", () => {
    const desk = deskOf();
    expect(reactToHallLine(desk, "hexx", "Done. Tests green.", "up")).toEqual({ kept: true, to: "Hexx" });
    expect(hallSelfOf(readFileSync(join(desk.claudeHome, "agents", "hexx.md"), "utf8")).notes.join("\n")).toContain("Keani liked this Hall line");
    expect(readFileSync(join(desk.claudeHome, "agents", "jig.md"), "utf8")).not.toContain("Keani liked");
  });

  it("\"That's off\" with Keani's words steers that member's next Hall line", () => {
    const desk = deskOf();
    expect(reactToHallLine(desk, "mars", "This is a GAME-CHANGER!!", "off", "  too much hype  ")).toMatchObject({ kept: true });
    const crew = crewOf(desk.claudeHome);
    const voice = hallVoiceOf(crew, false, hallSelvesOf(desk.claudeHome, crew));
    expect(voice.slice(voice.indexOf("@mars:"), voice.indexOf("@maya:"))).toContain("Keani said this Hall line was off: too much hype");
  });

  it("refuses a line from someone not on the crew, an unknown reaction and an empty line", () => {
    const desk = deskOf();
    expect(reactToHallLine(desk, "stranger", "hi", "up")).toMatchObject({ kept: false });
    expect(reactToHallLine(desk, "hexx", "hi", "love")).toMatchObject({ kept: false });
    expect(reactToHallLine(desk, "hexx", "   ", "up")).toMatchObject({ kept: false });
  });
});
