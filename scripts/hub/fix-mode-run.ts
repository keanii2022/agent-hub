import { FIX_PROJECT } from "./fix-report";
import { houseNotePath } from "./house-notes";
import { isRunning, readJson, type EndedChat } from "./talk-to-house";

// The notes of the one fix-mode run (step 179). Apart from fix-mode.ts so the
// crew clock can ask whether one is going without loading the phone server.

export type StartedFixModeRun = { runId: string; startedAt: string; pid: number; carrier?: string; fix: string };

/** What the crew clock says while a fix-mode run is going. */
export const FIX_MODE_BUSY_WORDS = "Hexx is fixing something you reported, so other crew work waits.";

export function fixModeRunFiles(chatsFolder: string) {
  return {
    started: houseNotePath(chatsFolder, FIX_PROJECT, ".fix-mode.started.json"),
    done: houseNotePath(chatsFolder, FIX_PROJECT, ".fix-mode.done.json"),
    stream: houseNotePath(chatsFolder, FIX_PROJECT, ".fix-mode.stream.jsonl"),
    log: houseNotePath(chatsFolder, FIX_PROJECT, ".fix-mode.log"),
  };
}

export function isFixModeRunning(chatsFolder: string): boolean {
  const files = fixModeRunFiles(chatsFolder);
  return isRunning(readJson<StartedFixModeRun>(files.started), readJson<EndedChat>(files.done));
}
