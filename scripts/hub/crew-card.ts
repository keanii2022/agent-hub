import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CREW_SCHOOL_FOLDER } from "../../lib/hub/capped-log";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { hubDatabasePath } from "../../lib/hub/running";
import { setStandingGoal } from "../crew/goals";
import { updateFileLocked } from "../crew/safe-write.mjs";
import { agentsFolderOf, crewOf, type CrewAgent } from "./crew";
import { NOTES_END, NOTES_START } from "./send-back";
import { chatsFolderOf, claudeHomeFrom } from "./talk-to-house";

// Step 162: each crew member's personality card (docs/crew-personalities-draft.md,
// OK'd by Keani) lives in that member's own agent file, between card markers, so
// the Hall speaks each member from their own file and School keeps growing it.

export const CARD_START = "<!-- card:start -->";
export const CARD_END = "<!-- card:end -->";
export const LESSONS_START = "<!-- lessons:start -->";
export const LESSONS_END = "<!-- lessons:end -->";
export const CARDS_DOC = "docs/crew-personalities-draft.md";
export const GETTING_BETTER_LABEL = "Getting better at";
/** The School goal kind a card's "Getting better at" becomes, so report cards mark it. */
export const GROWTH_GOAL_KIND = "my own growth";
export const GROWTH_GOAL_STEPS = 5;
export const CARD_GOAL_FROM = "card";

export type CrewCard = { heading: string; lines: string[] };
/** What the Hall reads from one member's file: their card, the rules School proved, Keani's newest notes. */
export type HallSelf = { card: string[]; rules: string[]; notes: string[] };

/** Each `## Name` section's labelled lines (`- **Sounds like:** ...`), in the doc's order. Sections with none, like the doc's closing notes, are left out. */
export function crewCardsOf(doc: string): CrewCard[] {
  const cards: CrewCard[] = [];
  let current: CrewCard | null = null;
  for (const line of doc.split("\n")) {
    const heading = /^## (.+)$/.exec(line);
    if (heading !== null) {
      current = { heading: heading[1].trim(), lines: [] };
      cards.push(current);
    } else if (current !== null && /^- \*\*[^*]+:\*\*/.test(line)) current.lines.push(line);
  }
  return cards.filter((card) => card.lines.length > 0);
}

/** The crew member a card's heading names: "C (Carmina)" is carmina, "Big Bro" is big-bro. */
export function cardOwnerOf(heading: string, crew: readonly CrewAgent[]): CrewAgent | null {
  const match = /^([^(]+?)\s*(?:\(([^)]+)\))?$/.exec(heading.trim());
  const calls = [match?.[1], match?.[2]].filter((call): call is string => call !== undefined).map((call) => call.toLowerCase());
  for (const call of calls) {
    const owner = crew.find((agent) => agent.callNames.includes(call));
    if (owner !== undefined) return owner;
  }
  return null;
}

export function gettingBetterOf(card: CrewCard): string | null {
  const line = card.lines.find((each) => each.startsWith(`- **${GETTING_BETTER_LABEL}:**`));
  return line === undefined ? null : line.slice(`- **${GETTING_BETTER_LABEL}:**`.length).trim();
}

export function cardBlockOf(card: CrewCard, okayedOn: string): string {
  return [CARD_START, `## Who you are as a person (Keani's card, ${okayedOn})`, "", "This is how you sound and who you are with the crew. In the Hall you talk like this, never like the others.", "", ...card.lines, CARD_END].join("\n");
}

/** The agent file with its card block redrawn: in place, else right after the lessons block, else after the frontmatter. */
export function fileWithCard(file: string, block: string): string {
  const start = file.indexOf(CARD_START);
  const end = file.indexOf(CARD_END, start);
  if (start >= 0 && end >= 0) return file.slice(0, start) + block + file.slice(end + CARD_END.length);
  const lessonsEnd = file.indexOf(LESSONS_END);
  if (lessonsEnd >= 0) {
    const after = lessonsEnd + LESSONS_END.length;
    return `${file.slice(0, after)}\n\n${block}${file.slice(after)}`;
  }
  const frontmatterEnd = file.startsWith("---\n") ? file.indexOf("\n---\n", 4) : -1;
  if (frontmatterEnd >= 0) {
    const after = frontmatterEnd + "\n---\n".length;
    return `${file.slice(0, after)}\n${block}\n${file.slice(after)}`;
  }
  return `${block}\n\n${file}`;
}

function blockLines(file: string, start: string, end: string): string[] {
  const from = file.indexOf(start);
  const to = file.indexOf(end, from);
  if (from < 0 || to < 0) return [];
  return file.slice(from + start.length, to).split("\n");
}

/** The Hall's view of one agent file. Rules are the proven ones only; the lessons block's own instructions are left out. */
export function hallSelfOf(file: string): HallSelf {
  const bullets = (lines: string[]) => lines.filter((line) => line.startsWith("- ")).map((line) => line.slice(2).trim());
  return {
    card: bullets(blockLines(file, CARD_START, CARD_END)),
    rules: bullets(blockLines(file, LESSONS_START, LESSONS_END)),
    notes: bullets(blockLines(file, NOTES_START, NOTES_END)),
  };
}

/** Every crew member's Hall view, read fresh from their own file. A file that can't be read gives an empty self. */
export function hallSelvesOf(claudeHome: string, crew: readonly CrewAgent[]): Map<string, HallSelf> {
  const selves = new Map<string, HallSelf>();
  for (const agent of crew) {
    try {
      selves.set(agent.name, hallSelfOf(readFileSync(join(agentsFolderOf(claudeHome), `${agent.name}.md`), "utf8")));
    } catch {
      selves.set(agent.name, { card: [], rules: [], notes: [] });
    }
  }
  return selves;
}

export type CardsApplied = { written: string[]; unmatched: string[] };

/** Writes each card into its owner's agent file and sets their "Getting better at" as a School goal. */
export function applyCrewCards(doc: string, claudeHome: string, dataFolder: string, now: Date): CardsApplied {
  const crew = crewOf(claudeHome);
  const okayedOn = now.toLocaleDateString("en-CA");
  const applied: CardsApplied = { written: [], unmatched: [] };
  for (const card of crewCardsOf(doc)) {
    const owner = cardOwnerOf(card.heading, crew);
    const file = owner === null ? null : join(agentsFolderOf(claudeHome), `${owner.name}.md`);
    if (owner === null || file === null || !existsSync(file)) {
      applied.unmatched.push(card.heading);
      continue;
    }
    updateFileLocked(file, (text: string | null) => (text === null ? null : fileWithCard(text, cardBlockOf(card, okayedOn))));
    const better = gettingBetterOf(card);
    const shelf = join(dataFolder, CREW_SCHOOL_FOLDER, owner.name);
    if (better !== null && existsSync(shelf)) setStandingGoal(shelf, better, GROWTH_GOAL_KIND, GROWTH_GOAL_STEPS, CARD_GOAL_FROM, now);
    applied.written.push(owner.name);
  }
  return applied;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = join(fileURLToPath(import.meta.url), "..", "..", "..");
  const dataFolder = hubDataFolderOf(chatsFolderOf(hubDatabasePath()));
  const applied = applyCrewCards(readFileSync(join(repo, CARDS_DOC), "utf8"), claudeHomeFrom(), dataFolder, new Date());
  console.log(`Cards written for ${applied.written.join(", ") || "nobody"}.${applied.unmatched.length > 0 ? ` No crew member for: ${applied.unmatched.join(", ")}.` : ""}`);
}
