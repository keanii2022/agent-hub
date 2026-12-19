// Keani's Can switches (step 160), read by every chat run. Kept apart from
// settings.ts so the chat scripts don't import the crew clock, which imports them.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CREW_RULES_FILE, crewRuleWithout, switchesOffOf, type CrewCanSwitch, type HouseChatRule } from "../../config/houses";

export function crewRulesOffIn(dataFolder: string): CrewCanSwitch[] {
  try {
    return switchesOffOf(JSON.parse(readFileSync(join(dataFolder, CREW_RULES_FILE), "utf8")));
  } catch {
    return [];
  }
}

/** The crew's live rule for a chat run: the default with Keani's switched-off Can items taken out. */
export function crewChatRuleIn(dataFolder: string): HouseChatRule {
  return crewRuleWithout(crewRulesOffIn(dataFolder));
}
