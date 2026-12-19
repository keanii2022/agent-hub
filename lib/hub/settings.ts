// The stage's Settings (step 156): four small rows. The crew clock's switch
// loads and unloads the same launchd agent `npm run crew:clock:install` does;
// what the crew may do without asking is the house rule as plain lines, each
// Can line a switch (step 160); the Big Bro pager lives in Google Apps Script,
// so the hub only says that.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CREW_CAN_SWITCHES, CREW_RULES_FILE, crewRuleWithout, isCrewCanSwitch, type CrewCanSwitch } from "../../config/houses";
import { crewRulesOffIn } from "./crew-rules";
import {
  CLOCK_AGENT_LABEL,
  CLOCK_TICK_SECONDS,
  installClockAgent,
  uninstallClockAgent,
  type ClockAgentDoors,
  type ClockAgentPlace,
} from "../../scripts/hub/crew-clock-agent";

/** `uid` is null off macOS, where there's no launchd to ask. */
export type CrewClockDoors = Omit<ClockAgentDoors, "uid"> & { uid: number | null };
export type CrewClockNow = { on: boolean; canSwitch: boolean; everyMinutes: number };
export type CrewClockSwitch = CrewClockNow & { done: boolean; said: string };

export function crewClockOf(doors: CrewClockDoors): CrewClockNow {
  const everyMinutes = CLOCK_TICK_SECONDS / 60;
  if (doors.uid === null) return { on: false, canSwitch: false, everyMinutes };
  const on = doors.run("launchctl", ["print", `gui/${doors.uid}/${CLOCK_AGENT_LABEL}`]).ok;
  return { on, canSwitch: true, everyMinutes };
}

export function switchCrewClock(on: boolean, doors: CrewClockDoors, place: () => ClockAgentPlace): CrewClockSwitch {
  if (doors.uid === null) return { ...crewClockOf(doors), done: false, said: "The crew clock only runs on a Mac." };
  const agentDoors = { ...doors, uid: doors.uid };
  const outcome = on ? installClockAgent(place(), agentDoors) : uninstallClockAgent(agentDoors);
  return { ...crewClockOf(doors), done: outcome.done, said: outcome.said.join(" ") };
}

const PLAIN_TOOL_WORDS: Record<string, string> = {
  "Read(./**)": "Read and search its own project",
  Grep: "Read and search its own project",
  Glob: "Read and search its own project",
  "Edit(./**)": "Change files in its own project",
  "Write(./**)": "Change files in its own project",
  "Bash(git status:*)": "Look at git status, diffs and history",
  "Bash(git diff:*)": "Look at git status, diffs and history",
  "Bash(git log:*)": "Look at git status, diffs and history",
  "Bash(npm test:*)": "Run the project's tests",
  "Bash(npm run test:*)": "Run the project's tests",
  "Bash(git push --force:*)": "Force push",
  "Bash(git push -f:*)": "Force push",
  "Bash(git push --force-with-lease:*)": "Force push",
  "Bash(rm:*)": "Delete files with rm",
  "Bash(curl:*)": "Download with curl or wget",
  "Bash(wget:*)": "Download with curl or wget",
  WebFetch: "Go on the web",
  WebSearch: "Go on the web",
};

/** One plain line per kind of thing, in the rule's order; a tool with no plain words shows as written. */
export function plainToolLinesOf(tools: readonly string[]): string[] {
  return [...new Set(tools.map((tool) => PLAIN_TOOL_WORDS[tool] ?? tool))];
}

export const PARALLEL_WORDS = "In a /parallel run it may also use helpers, commit, merge and push its own parallel branch.";
export const ASKS_WORDS = "Anything else waits for your Allow or Deny.";
export const OFF_WORDS = "Off means they ask you first.";

export type CrewCanLine = { switch: CrewCanSwitch; words: string; on: boolean };
export type CrewAllowed = { may: CrewCanLine[]; never: string[]; parallel: string; asks: string; off: string };

export function crewAllowedOf(off: readonly CrewCanSwitch[]): CrewAllowed {
  const may = (Object.keys(CREW_CAN_SWITCHES) as CrewCanSwitch[]).map((name) => ({ switch: name, words: plainToolLinesOf(CREW_CAN_SWITCHES[name])[0], on: !off.includes(name) }));
  return { may, never: plainToolLinesOf(crewRuleWithout(off).disallowedTools), parallel: PARALLEL_WORDS, asks: ASKS_WORDS, off: OFF_WORDS };
}

/** Turns one Can item on or off in the data folder's crew-rules file; null for anything that isn't one. */
export function switchCrewRule(dataFolder: string, name: unknown, on: unknown): CrewAllowed | null {
  if (!isCrewCanSwitch(name) || typeof on !== "boolean") return null;
  const off = crewRulesOffIn(dataFolder).filter((other) => other !== name);
  if (!on) off.push(name);
  mkdirSync(dataFolder, { recursive: true });
  writeFileSync(join(dataFolder, CREW_RULES_FILE), `${JSON.stringify({ off }, null, 2)}\n`);
  return crewAllowedOf(crewRulesOffIn(dataFolder));
}

export const PAGER_WORDS = "It runs in Google Apps Script, outside the hub, and its triggers are turned off there. The hub hears nothing from it.";

export type SettingsNow = { clock: CrewClockNow; crew: CrewAllowed; pager: { words: string } };

export function settingsOf(doors: CrewClockDoors, dataFolder: string): SettingsNow {
  return { clock: crewClockOf(doors), crew: crewAllowedOf(crewRulesOffIn(dataFolder)), pager: { words: PAGER_WORDS } };
}
