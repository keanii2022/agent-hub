import { dirname } from "node:path";
import { hubDatabasePath } from "../lib/hub";
import { NOTES_FOUND_AT_MOST, noteLineOf, searchCrewNotes } from "../scripts/hub/crew-notebook";
import type { Tool } from "./tools";

// Step 176: any chat with the hub's server can look up what the crew learned,
// so a member called by name in a normal chat finds the same lessons hub runs do.

export type NotebookToolHub = {
  /** The hub's data folder; by default the one beside the hub's database. */
  dataFolder?: () => string;
};

export const crewNotesTool: Tool = {
  name: "crew_notes",
  description:
    "Searches the crew notebook: the short lessons the whole crew shares (from school, Keani's chats and Keani's reactions in the Hall). Call it before a job with a few words about the task, like 'phone layout' or 'cold email', and use the notes that fit. Only reads.",
  inputSchema: {
    type: "object",
    properties: {
      words: { type: "string", description: "What the job is about, in a few words. Leave it out for the newest notes." },
      by: { type: "string", description: "Only one crew member's notes, by agent name (sora, big-bro)." },
      limit: { type: "number", description: `How many notes, 1 to 20. Defaults to ${NOTES_FOUND_AT_MOST}.` },
    },
    additionalProperties: false,
  },
  call(hub, input) {
    const words = typeof input.words === "string" ? input.words : undefined;
    const by = typeof input.by === "string" && input.by.trim() !== "" ? input.by.trim().toLowerCase() : undefined;
    const limit = typeof input.limit === "number" ? input.limit : undefined;
    const dataFolder = hub.dataFolder?.() ?? dirname(hubDatabasePath());
    let notes;
    try {
      notes = searchCrewNotes(dataFolder, { words, by, limit, asker: "crew_notes" }, hub.now());
    } catch {
      return { text: "The crew notebook couldn't be read.", refused: true };
    }
    if (notes.length === 0) return { text: words === undefined ? "The crew notebook is empty so far." : "Nothing in the crew notebook fits that yet.", refused: false };
    return { text: notes.map(noteLineOf).join("\n"), refused: false };
  },
};
