import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, delimiter } from "node:path";
import type { HouseCommands } from "../../../config/houses";
import { checkFeedLine, type FeedProblem } from "../checker";
import { NOTES_NEEDED_FOR, SENT_BACK_FOR_REWORK, SYSTEM_AGENT, WAITING_STATUS, type FeedLine } from "../format";
import { openRequestsFrom } from "../requests";
import { fullFolder } from "./house-folders";

// A project's own asks, from the two one-shot commands its house names (step
// 38, the same road as Q6). `asks` prints what is waiting on the owner, one
// JSON object per line:
//   {"id": "...", "title": "...", "what": "...", "choices": [{"id": "...", "label": "...", "needsNote": true}], "link": "..."}
// The hub only runs the command and reads what it prints; it never opens the
// project's files or services (H3). An ask that doesn't say enough is
// refused, never guessed (H8).

/** Long enough for npm and Node to start on a busy Mac. */
export const PROJECT_COMMAND_TIMEOUT_MS = 15_000;

/** More than any list of asks or one answer needs; a command printing past it counts as failed. */
const MOST_PRINTED_BYTES = 1024 * 1024;

/** The step every line from a project's asks uses. */
export const ASKS_STEP = "asks";

export type ProjectCommandCall = {
  folder: string;
  /** The command's words, exactly as the house names them. */
  args: readonly string[];
  timeoutMs: number;
  /** What the command reads on its standard input; nothing when left out. */
  input?: string;
};

/** What the command printed, or "failed" when it couldn't start, timed out or exited with an error. */
export type ProjectCommandRunner = (call: ProjectCommandCall) => Promise<{ stdout: string } | "failed">;

const PASSED_ON_VARIABLES = ["HOME", "USER", "LANG", "TMPDIR"];

/**
 * The only settings a project command sees: the hub's own (keys, its record's
 * whereabouts) stay with the hub. The widget starts Node without the owner's
 * shell setup, so npm and node are found next to the Node that runs the hub.
 */
export function commandEnvironment(environment: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  // Next's types make NODE_ENV required on every environment; a project command is not a Next app and gets none.
  const kept = {} as NodeJS.ProcessEnv;
  for (const name of PASSED_ON_VARIABLES) {
    const value = environment[name];
    if (value !== undefined) kept[name] = value;
  }
  kept.PATH = [dirname(process.execPath), environment.PATH ?? ""].join(delimiter);
  return kept;
}

/**
 * Runs the command with no shell and without holding up the hub. It starts
 * its own process group, so on a timeout everything it started is stopped
 * with it: npm alone would leave the real script running.
 */
export const runProjectCommand: ProjectCommandRunner = ({ folder, args, timeoutMs, input }) =>
  new Promise((settle) => {
    const [program, ...rest] = args;
    if (program === undefined) return settle("failed");
    let settled = false;
    const finish = (result: { stdout: string } | "failed") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      settle(result);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(program, rest, {
        cwd: fullFolder(folder),
        env: commandEnvironment(),
        detached: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      return settle("failed");
    }
    const stopAll = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
      child.stdout?.destroy();
      finish("failed");
    };
    // Settled here rather than on "close": a process that left the group could hold the output open for good.
    const timer = setTimeout(stopAll, timeoutMs);
    const printed: Buffer[] = [];
    let printedBytes = 0;
    child.stdout?.on("data", (chunk: Buffer) => {
      printedBytes += chunk.length;
      if (printedBytes > MOST_PRINTED_BYTES) stopAll();
      else printed.push(chunk);
    });
    child.on("error", () => finish("failed"));
    child.on("close", (code) => finish(code === 0 ? { stdout: Buffer.concat(printed).toString("utf8") } : "failed"));
    // A command that never reads its input closes it early; that is its business.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });

export class ProjectAsksError extends Error {}

type Ask = {
  id: string;
  title: string;
  what: string;
  choices: { id: string; label: string; needsNote: boolean }[];
  link: string | null;
};

const ASK_PARTS = ["id", "title", "what", "choices", "link"];
const CHOICE_PARTS = ["id", "label", "needsNote"];
// The desk takes line ids up to 200 characters, and a line id adds "#", a 12-character hash and maybe "-again-<time>".
const LONGEST_ASK_ID = 150;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

function readChoice(value: unknown): Ask["choices"][number] | string {
  if (!isPlainRecord(value)) return "One of its choices isn't written as a choice.";
  const unknownPart = Object.keys(value).find((part) => !CHOICE_PARTS.includes(part));
  if (unknownPart !== undefined) return `One of its choices has a part the hub doesn't know: ${unknownPart}.`;
  const { id, label, needsNote } = value;
  if (!isText(id) || id !== id.trim()) return "One of its choices has no short name the hub can use.";
  if (!isText(label)) return `Its choice "${id}" has no label to show.`;
  if (needsNote !== undefined && typeof needsNote !== "boolean") {
    return `Its choice "${id}" says whether it needs a note in a way the hub can't read.`;
  }
  return { id, label, needsNote: needsNote === true };
}

/** One printed line as an ask, or why it can't be one. */
function readAsk(text: string): Ask | string {
  let printed: unknown;
  try {
    printed = JSON.parse(text);
  } catch {
    return "This line isn't written as an ask.";
  }
  if (!isPlainRecord(printed)) return "This line isn't written as an ask.";
  const unknownPart = Object.keys(printed).find((part) => !ASK_PARTS.includes(part));
  if (unknownPart !== undefined) return `This ask has a part the hub doesn't know: ${unknownPart}.`;
  const { id, title, what, choices, link } = printed;
  if (!isText(id) || id !== id.trim() || id.length > LONGEST_ASK_ID) return "This ask has no id the hub can use.";
  if (!isText(title)) return `Ask "${id}" has no title.`;
  if (!isText(what)) return `Ask "${id}" doesn't say what it is about.`;
  if (!Array.isArray(choices) || choices.length === 0) return `Ask "${id}" lists no choices.`;
  const read: Ask["choices"] = [];
  for (const choice of choices.map(readChoice)) {
    if (typeof choice === "string") return `Ask "${id}": ${choice}`;
    if (read.some((earlier) => earlier.id === choice.id)) return `Ask "${id}" lists the choice "${choice.id}" twice.`;
    read.push(choice);
  }
  if (link !== undefined && !isText(link)) return `Ask "${id}" has a link the hub can't read.`;
  return { id, title, what, choices: read, link: link ?? null };
}

/** The id an ask's printed line had, if it had one, even when the rest can't be read. */
function idOf(text: string): string | null {
  try {
    const printed: unknown = JSON.parse(text);
    return isPlainRecord(printed) && isText(printed.id) ? printed.id : null;
  } catch {
    return null;
  }
}

// An ask the project changes (a redraft, say) is a new question, so it gets a
// new line. The same ask printed again is the line the hub already keeps.
function lineIdOf(ask: Ask): string {
  const content = JSON.stringify([ask.title, ask.what, ask.choices, ask.link]);
  return `${ask.id}#${createHash("sha256").update(content).digest("hex").slice(0, 12)}`;
}

export type RefusedAsk = {
  /** Always null: a printed ask has no row number. Kept so every real feed reports refusals alike. */
  row: null;
  problems: FeedProblem[];
};

export type ProjectAsksReading = {
  lines: FeedLine[];
  refused: RefusedAsk[];
  newestRow: null;
};

export type ProjectAsksSetup = {
  project: string;
  commands: HouseCommands;
  /** The time a newly seen ask is first waiting from. */
  now: () => Date;
  run?: ProjectCommandRunner;
  timeoutMs?: number;
};

export type AsksReading = { asks: Ask[]; refused: RefusedAsk[]; printedIds: Set<string> };

/**
 * Runs the project's `asks` command once and reads what it printed. Throws
 * `ProjectAsksError` when the command fails, times out, or prints only junk:
 * then the project's records can't be read, and nothing else is touched.
 */
export async function askProject(setup: ProjectAsksSetup): Promise<AsksReading> {
  const { commands, run = runProjectCommand, timeoutMs = PROJECT_COMMAND_TIMEOUT_MS } = setup;
  const ran = await run({ folder: commands.folder, args: commands.asks, timeoutMs });
  if (ran === "failed") throw new ProjectAsksError(`${setup.project}'s asks command didn't finish.`);

  const printed = ran.stdout.split("\n").filter((text) => text.trim() !== "");
  const asks: Ask[] = [];
  const refused: RefusedAsk[] = [];
  const printedIds = new Set<string>();
  for (const text of printed) {
    const id = idOf(text);
    if (id !== null) printedIds.add(id);
    const ask = readAsk(text);
    if (typeof ask === "string") refused.push({ row: null, problems: [{ field: null, reason: ask }] });
    else if (asks.some((earlier) => earlier.id === ask.id)) {
      refused.push({ row: null, problems: [{ field: "request", reason: `Ask "${ask.id}" was printed twice.` }] });
    } else asks.push(ask);
  }
  if (printed.length > 0 && asks.length === 0) {
    throw new ProjectAsksError(`${setup.project}'s asks command printed nothing the hub can read.`);
  }
  return { asks, refused, printedIds };
}

/**
 * The project's asks as feed lines, given what the hub already keeps for it:
 * a waiting line for each ask it hasn't seen yet, or that comes back after
 * the hub took it off the desk, and a closing line for each waiting request
 * the project left out of this reading and the one before it
 * (`printedBefore`, null when there was no clean one). One blank answer is
 * not enough to close anything. When any printed line was junk, nothing is
 * closed: the hub can't tell what is still waiting.
 */
export function asksAsLines(
  setup: Pick<ProjectAsksSetup, "project" | "now">,
  reading: AsksReading & { printedBefore: ReadonlySet<string> | null },
  kept: readonly FeedLine[],
): ProjectAsksReading {
  const { project } = setup;
  const when = setup.now().toISOString().replace(/\.000Z$/, "Z");
  const keptIds = new Set(kept.map((line) => line.id));
  const ownLines = kept.filter((line) => line.project === project);
  const open = openRequestsFrom(ownLines);
  const result: ProjectAsksReading = { lines: [], refused: [...reading.refused], newestRow: null };

  const take = (candidate: unknown) => {
    const checked = checkFeedLine(candidate);
    if (!checked.ok) result.refused.push({ row: null, problems: checked.problems });
    else if (!keptIds.has(checked.line.id)) result.lines.push(checked.line);
  };

  // Only the hub's own "no longer waiting", or an answer that sent it back for
  // rework, brings an ask back: any other answer at the desk stays answered (H6).
  const wasTakenOffAsGone = (request: string) => {
    const newest = ownLines.findLast((line) => line.request === request);
    if (newest === undefined) return false;
    if (newest.id === `${newest.refers_to}-gone`) return true;
    const details = newest.details;
    const sentBack = typeof details === "object" && details !== null && !Array.isArray(details) && details[SENT_BACK_FOR_REWORK] === true;
    return newest.id === `${newest.refers_to}-answered` && sentBack;
  };

  for (const ask of reading.asks) {
    const lineId = lineIdOf(ask);
    const isBack = keptIds.has(lineId) && !open.some((waiting) => waiting.request === ask.id) && wasTakenOffAsGone(ask.id);
    take({
      project,
      agent: SYSTEM_AGENT,
      request: ask.id,
      step: ASKS_STEP,
      what: `${ask.title}: ${ask.what}`,
      status: WAITING_STATUS,
      when,
      id: isBack ? `${lineId}-again-${when}` : lineId,
      choices: ask.choices.map(({ id, label }) => ({ id, label })),
      details: {
        title: ask.title,
        what: ask.what,
        ...(ask.link !== null && { link: ask.link }),
        [NOTES_NEEDED_FOR]: ask.choices.filter((choice) => choice.needsNote).map((choice) => choice.id),
      },
      demo: false,
    });
  }

  const { printedBefore } = reading;
  if (reading.refused.length === 0 && printedBefore !== null) {
    for (const waiting of open) {
      if (reading.printedIds.has(waiting.request) || printedBefore.has(waiting.request)) continue;
      take({
        project,
        agent: waiting.agent,
        request: waiting.request,
        step: ASKS_STEP,
        what: `No longer waiting in ${project}`,
        status: "done",
        when,
        id: `${waiting.id}-gone`,
        refers_to: waiting.id,
        demo: false,
      });
    }
  }
  return result;
}
