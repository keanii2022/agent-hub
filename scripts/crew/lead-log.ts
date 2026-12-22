// Every lead outreach puts on a Notion board, kept on disk too, so the phone can show who
// was found and when without a Notion key or a network call.

import { join } from "node:path";
import { appendCapped, jsonLinesOf } from "../../lib/hub/capped-log";

export const LEAD_LOG_FOLDER = "outreach";
export const LEAD_LOG_FILE = "leads.jsonl";

export type LoggedLead = { at: string; board: string; name: string; detail: string };

export function leadLogOf(dataFolder: string): string {
  return join(dataFolder, LEAD_LOG_FOLDER, LEAD_LOG_FILE);
}

export function logLead(dataFolder: string, lead: LoggedLead): void {
  appendCapped(leadLogOf(dataFolder), lead);
}

/** Today's leads, oldest first, as the phone reads them. */
export function leadsTodayOf(dataFolder: string, now: Date): LoggedLead[] {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return jsonLinesOf<LoggedLead>(leadLogOf(dataFolder), midnight).filter(
    (lead) => typeof lead.name === "string" && typeof lead.board === "string" && Date.parse(lead.at) >= midnight.getTime() && Date.parse(lead.at) <= now.getTime(),
  );
}
