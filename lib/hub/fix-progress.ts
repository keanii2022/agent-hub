import type { FixState } from "./fix-chats";

// How far a fix-mode run has got (step 179), read from what it really did:
// opening files is looking, changing one is building, running a check after
// that is checking. Nothing here is guessed from the time that passed (H10).

export type FixStep = "looking" | "building" | "checking";
export type FixProgress = {
  step: FixStep;
  /** The newest thing the crew said while working. */
  doing: string | null;
  minutes: number;
  /** How many of the owner's lines the run hasn't been given yet. */
  unread: number;
};

const CHANGES_A_FILE = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
const RUNS_A_CHECK = /\b(vitest|playwright test|npm (run )?test|tsc)\b/;
const FOR_THE_RECORDS = /^\W*(FIXED|READY|NEEDS YOU|USED|LESSON)\W*:/i;
const DOING_LETTERS_AT_MOST = 140;

type Block = { type?: string; text?: unknown; name?: unknown; input?: { command?: unknown } };

function blocksIn(streamText: string): Block[] {
  return streamText.split("\n").flatMap((line) => {
    if (!line.includes('"type":"assistant"')) return [];
    try {
      const entry = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
      return entry.type === "assistant" && Array.isArray(entry.message?.content) ? (entry.message.content as Block[]) : [];
    } catch {
      // The last line may still be being written.
      return [];
    }
  });
}

function shortLineOf(text: string): string | null {
  const line = text
    .split("\n")
    .map((each) => each.replace(/\*\*|`|^#+\s*/g, "").trim())
    .find((each) => each !== "" && !FOR_THE_RECORDS.test(each));
  if (line === undefined) return null;
  return line.length <= DOING_LETTERS_AT_MOST ? line : `${line.slice(0, DOING_LETTERS_AT_MOST - 1).trimEnd()}…`;
}

/** The furthest step the run reached, so going back to change something never empties the bar. */
export function readRun(streamText: string, runsTheCheck: (command: string) => boolean = (command) => RUNS_A_CHECK.test(command)): Pick<FixProgress, "step" | "doing"> {
  let step: FixStep = "looking";
  let doing: string | null = null;
  for (const block of blocksIn(streamText)) {
    if (block.type === "text" && typeof block.text === "string") doing = shortLineOf(block.text) ?? doing;
    if (block.type !== "tool_use") continue;
    if (step === "looking" && CHANGES_A_FILE.has(String(block.name))) step = "building";
    else if (step === "building" && block.name === "Bash" && runsTheCheck(String(block.input?.command ?? ""))) step = "checking";
  }
  return { step, doing };
}

export function fixProgressOf(fix: { state: FixState; runId: string | null; unheard: readonly string[] }, run: { runId: string; startedAt: string } | null, streamText: () => string, now: Date): FixProgress | null {
  if (fix.state !== "working" || run === null || run.runId !== fix.runId) return null;
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(run.startedAt)) / 60_000));
  return { ...readRun(streamText()), minutes, unread: fix.unheard.length };
}
