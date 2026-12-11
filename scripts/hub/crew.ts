import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The owner's crew answers the house chat (step 54). The crew is whatever agent
// files sit in Claude Code's agents folder (~/.claude/agents), read fresh each
// time, so a new or renamed agent needs no change here. Each message goes to
// one agent: the one the owner names, else the one whose description fits the
// words, else the builder. No model call: who answers is known the moment
// the message is sent (step 55). Step 60: a message that names nobody and fits
// nobody's job stays with whoever answered last, and server work goes to the builder.

export type CrewAgent = {
  /** The name Claude Code knows the agent by: `claude --agent <name>`. */
  name: string;
  /** What the chat calls it, such as "C" for carmina. */
  display: string;
  /** One short word or phrase from its description, such as "builder". */
  role: string;
  description: string;
  /** Every way the owner might call it, lower case: its name, display name and nickname. */
  callNames: string[];
};

export type RouteHow = "named" | "job" | "matched" | "followed" | "default";
export type Route = { agent: CrewAgent; how: RouteHow };

/** Who answers when nothing else decides it: the one who builds. */
export const DEFAULT_AGENT = "hexx";
/** Who looks at a screenshot sent with no words: it can't be read for a job until someone sees it. */
export const SCREENSHOT_AGENT = "sora";

/** What the owner asks of the builder in plain words: a link to try on the phone, a tunnel, a restart. */
const BUILDER_JOB_WORDS = /(?<![a-z])(?:phones?|tunnels?|servers?|restart(?:s|ed|ing)?|deploy(?:s|ed|ing|ment)?|links?)(?![a-z])/i;
/** With a screenshot, these say it shows something broken, so the builder looks. */
const BUG_WORDS = /(?<![a-z])(?:bugs?|broken|breaks?|errors?|crash(?:es|ed)?|fails?|failing|wrong)(?![a-z])/i;
/** Stems so common in the owner's words that they never move a message on their own: "test it on my phone" is not a tester's job. */
const WEAK_STEMS = new Set(["test"]);

const AGENT_NAME = /^[a-z0-9][a-z0-9-]*$/i;

export function agentsFolderOf(claudeHome: string): string {
  return join(claudeHome, "agents");
}

function frontmatterOf(text: string): Record<string, string> {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (block === null) return {};
  const fields: Record<string, string> = {};
  for (const line of block[1].split(/\r?\n/)) {
    const field = /^([a-z][\w-]*):\s*(.*)$/i.exec(line);
    if (field) fields[field[1]] = field[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return fields;
}

function capitalized(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** One agent from its file's frontmatter. Descriptions open like "C (Carmina), the Tester." or "Big Bro, Chief of Staff." */
export function crewAgentOf(fields: Record<string, string>): CrewAgent | null {
  const name = fields.name ?? "";
  if (!AGENT_NAME.test(name)) return null;
  const description = fields.description ?? "";
  const opening = /^\s*([^,.(]+?)\s*(?:\(([^)]+)\))?\s*,\s*(?:the\s+)?([^.,]+)/i.exec(description);
  const display = opening?.[1].trim() || capitalized(name);
  const role = opening?.[3].trim().toLowerCase() || "crew";
  const nickname = opening?.[2]?.trim();
  const callNames = [name, name.replaceAll("-", " "), display, ...(nickname ? [nickname] : [])].map((call) => call.toLowerCase());
  return { name, display, role, description, callNames: [...new Set(callNames)] };
}

/** The crew in the agents folder, by name; empty when there is none. */
export function crewOf(claudeHome: string): CrewAgent[] {
  let files: string[];
  try {
    files = readdirSync(agentsFolderOf(claudeHome)).filter((file) => file.endsWith(".md"));
  } catch {
    return [];
  }
  const crew: CrewAgent[] = [];
  for (const file of files.sort()) {
    try {
      const agent = crewAgentOf(frontmatterOf(readFileSync(join(agentsFolderOf(claudeHome), file), "utf8")));
      if (agent !== null && !crew.some((kept) => kept.name === agent.name)) crew.push(agent);
    } catch {
      // A file that can't be read is left out, not a reason to stop the chat.
    }
  }
  return crew;
}

/** "Hexx · builder": how a reply is signed in the chat. An agent no longer in the folder is signed with its name. */
export function crewLabelOf(crew: readonly CrewAgent[], name: string): string {
  const agent = crew.find((member) => member.name === name);
  return agent === undefined ? capitalized(name) : `${agent.display} · ${agent.role}`;
}

function escapedForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Words that only point at someone before the name: "send Jig", "hey mello". */
const POINTING_WORDS = /^(?:@|(?:send|ask|hey|yo|ok|okay)\s+)/;

/**
 * The agent the words call by name. A name at the very start counts even if it
 * is one letter ("C, test this"); further in, only names of three letters or
 * more do, so "plan C" or "a C program" don't call Carmina.
 */
export function namedAgentOf(crew: readonly CrewAgent[], words: string): CrewAgent | null {
  const text = words.trim().toLowerCase().replace(POINTING_WORDS, "");
  const calls = crew.flatMap((agent) => agent.callNames.map((call) => ({ agent, call }))).sort((a, b) => b.call.length - a.call.length);
  // A one-letter call ("C") is a whole word only before a space, comma or colon: "c'mon" and "C++" aren't calls.
  const atStart = calls.find(({ call }) => new RegExp(`^@?${escapedForPattern(call)}${call.length === 1 ? "(?=[\\s,:]|$)" : "(?![a-z0-9])"}`).test(text));
  if (atStart) return atStart.agent;
  let earliest: { agent: CrewAgent; at: number } | null = null;
  for (const { agent, call } of calls) {
    if (call.length < 3) continue;
    const at = text.search(new RegExp(`(?<![a-z0-9])${escapedForPattern(call)}(?![a-z0-9])`));
    if (at >= 0 && (earliest === null || at < earliest.at)) earliest = { agent, at };
  }
  return earliest?.agent ?? null;
}

const COMMON_WORDS = new Set(
  "about after also before does each every from have into just only says some than that them then they this what when where which with your".split(" "),
);

/** A word cut to its root, so "tests", "testing" and "tester" meet; short and common words are dropped. */
function stemOf(word: string): string | null {
  if (word.length < 4 || COMMON_WORDS.has(word)) return null;
  const stem = word.replace(/(?:ings?|ers?|ed|es|s)$/, "");
  return stem.length >= 4 ? stem : word;
}

function stemsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z]+/)
    .map(stemOf)
    .filter((stem): stem is string => stem !== null);
}

/**
 * The agent whose description shares the most telling words with the message;
 * null when none does or two tie. A word found in many descriptions tells less
 * and counts less, and one found in more than half tells nothing. The agent's
 * role weighs most: "build" leans to the builder even though the skeptic's
 * description mentions building too.
 */
export function matchedAgentOf(crew: readonly CrewAgent[], message: string, ignoring: ReadonlySet<string> = new Set()): CrewAgent | null {
  const callStems = new Set(crew.flatMap((agent) => agent.callNames.flatMap(stemsOf)));
  const described = crew.map((agent) => stemsOf(agent.description).filter((stem) => !callStems.has(stem)));
  const scores = crew.map((agent, index) => {
    const roleStems = stemsOf(agent.role);
    let score = 0;
    for (const stem of new Set(stemsOf(message).filter((stem) => !ignoring.has(stem)))) {
      if (roleStems.includes(stem)) score += 1;
      const describedBy = described.filter((stems) => stems.includes(stem)).length;
      if (describedBy === 0 || describedBy > crew.length / 2) continue;
      score += described[index].filter((found) => found === stem).length / describedBy;
    }
    return { agent, score };
  });
  const [best, second] = scores.sort((a, b) => b.score - a.score);
  if (best === undefined || best.score === 0 || (second !== undefined && second.score === best.score)) return null;
  return best.agent;
}

/** What else decides who answers: who answered last in the house, and whether a screenshot came with the words. */
export type RouteContext = { lastAgent?: string | null; hasScreenshot?: boolean };

/**
 * Picks who answers: the one named; else the builder for server work (or a
 * screenshot of a bug); else Sora for a screenshot with no words; else the one
 * whose job the words clearly fit; else whoever answered last; else the one
 * the weak words fit; else the builder (or the first agent when there is no builder).
 */
export function routeMessage(crew: readonly CrewAgent[], message: string, { lastAgent = null, hasScreenshot = false }: RouteContext = {}): Route | null {
  if (crew.length === 0) return null;
  const byName = (name: string | null) => crew.find((agent) => agent.name === name);
  const named = namedAgentOf(crew, message);
  if (named) return { agent: named, how: "named" };
  const builder = byName(DEFAULT_AGENT);
  if (builder && (BUILDER_JOB_WORDS.test(message) || (hasScreenshot && BUG_WORDS.test(message)))) return { agent: builder, how: "job" };
  const looker = byName(SCREENSHOT_AGENT);
  if (looker && hasScreenshot && message.trim() === "") return { agent: looker, how: "job" };
  const matched = matchedAgentOf(crew, message);
  // A clear fit still wins with the weak words left out.
  if (matched && matchedAgentOf(crew, message, WEAK_STEMS) === matched) return { agent: matched, how: "matched" };
  const last = byName(lastAgent);
  if (last) return { agent: last, how: "followed" };
  if (matched) return { agent: matched, how: "matched" };
  return { agent: builder ?? crew[0], how: "default" };
}
