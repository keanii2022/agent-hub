// A post Keani sent back with a note (step 187): the tap starts the crew
// member who reworks it, on Keani's own Claude plan, and the hub reads how far
// they got from what the run really did (H10). It only ever starts on a tap
// (H1). The hub changes nothing in the project: the run edits the post's own
// words file and puts it back through the project's own command (H3).

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HouseCommands, HousePostChange } from "../../config/houses";
import type { ProjectPost } from "../../lib/feed/posts";
import { fullFolder } from "../../lib/feed/translators/house-folders";
import { readRun, type FixStep } from "../../lib/hub/fix-progress";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { isSignedOutResult, SIGNED_OUT_WORDS } from "../../lib/hub/signed-out";
import { resultLineOf } from "./ask-claude";
import { limitWaitOf } from "./fix-mode";
import { closingWordsOf } from "./fix-report";
import { folderGateSettingsOf } from "./folder-gate-settings";
import { roundArgsOf } from "./improve-round";
import { carrierTokenOf, chatEnvironment, isRunning, mcpConfigFor, readJson, readText, tookStartingLock, writeWhole, type ChatDesk, type EndedChat } from "./talk-to-house";
import { signedOutWait } from "./claude-login";
import { limitNameOf, rememberWindowUse } from "./window-budget";

const CHANGE_TIMEOUT_MS = 10 * 60 * 1000;
const FOLDER_NAME = "post-changes";
const VERDICT_LINE = /^\W*(READY|NEEDS YOU)\W*:\s*(.+)$/gim;
const WHY_LETTERS_AT_MOST = 400;

type SentPost = ProjectPost & { project: string };

/** The newest run on a post. `held`: it never started, and why. */
type StartedChange = { runId: string; project: string; id: string; version: string; note: string; startedAt: string; pid?: number; carrier?: string; held?: string };

/** Where a sent-back post's rework stands. "done" shows on the new version, so the phone can say what it answers. */
export type PostChange =
  | { state: "not started"; note: string }
  | { state: "working"; note: string; step: FixStep; doing: string | null; minutes: number }
  | { state: "stuck"; note: string; why: string }
  | { state: "done"; note: string };

export type PostChangesSetup = {
  deskNow: () => ChatDesk;
  commandsOf: (project: string) => HouseCommands | null;
  /** The folder the hub's code runs from. */
  hubFolder?: string;
  makeId?: () => string;
  carrierOf?: (pid: number) => string | null;
};

export type PostChanges = {
  /** Starts the rework unless one is already going, or this version already had one and `again` isn't set. */
  start(post: SentPost, asked: { note: string; again?: boolean }): void;
  changeOf(post: SentPost): PostChange | null;
  /** When the newest rework ended, in ms; 0 when none has. Posts read before that are out of date. */
  lastEndedMs(): number;
  /** The run that stopped on this post without finishing it, for one buzz; null for one that never started. */
  stuckRunOf(post: SentPost): string | null;
};

const WORDS = {
  couldNotStart: "Mars couldn't be started.",
  outOfTime: "She ran out of time before she finished.",
  stopped: "She stopped before she finished.",
  notBack: "She said it's ready, but the new version didn't come back.",
  limit: "Claude's limit ran out before she finished.",
};

export function postChangePromptOf(post: SentPost, note: string, change: HousePostChange, media: string): string {
  const folder = `${media}/${post.id}`;
  const readyCommand = readyCommandOf(change, post.id);
  return [
    `Keani read your social post "${post.title}" on the phone and sent it back with this note:`,
    `"${note}"`,
    "",
    `Rework it now. Read ${folder}/${change.file} first, and ${change.guide} for how posts work here.${post.media.cover === null ? "" : ` Look at ${media}/${post.media.cover} so the words fit what people see.`}`,
    `Change only "words" in ${folder}/${change.file}, on every page the note is about. If the note doesn't name a page, that's all of them. Leave the title, the time, the media and anything about Buffer as they are, and never edit status.json.`,
    "",
    "How the words should be:",
    "- Do what the note says. Small tweaks to the old lines usually aren't enough: write it fresh when the note is about how it sounds.",
    "- Short, plain and direct, the way a person talks. No sales pitch, no coaching lines, no slogans, no neat pairs or lists of three.",
    "- The first line fits the picture. Each page gets its own words, not the same ones trimmed.",
    "- Only true things. No made-up customers, numbers or prices. Never the word \"AI\".",
    "",
    `Then run exactly this, from the folder you're in: ${readyCommand}`,
    "It says what's wrong or that it's ready. If something's wrong, fix it and run it again. That's the only command you can run, and nothing goes out from it: Keani reads the new version first.",
    "",
    "Skip the crew notebook for this one. Never ask for approval: work with what you're allowed.",
    "While you work, say one short plain line each time you start something new, like \"Read it, now writing it shorter\": Keani sees the newest one live. No file names in it.",
    "End your last reply with exactly one line, and no USED or LESSON lines:",
    "READY: <what's different now, in plain words>",
    "or NEEDS YOU: <the one thing Keani has to decide or do, in plain words>",
    "Use NEEDS YOU when the note asks for a different picture, clip, sound or time. You can't change those here, so say that plainly.",
  ].join("\n");
}

function readyCommandOf(change: HousePostChange, id: string): string {
  return [...change.ready, id].join(" ");
}

function verdictOf(closingWords: string): { isReady: boolean; words: string } | null {
  const last = [...closingWords.matchAll(VERDICT_LINE)].at(-1);
  return last === undefined ? null : { isReady: last[1].toUpperCase() === "READY", words: last[2].replace(/\*\*|`/g, "").trim().slice(0, WHY_LETTERS_AT_MOST) };
}

export function postChanges({ deskNow, commandsOf, hubFolder = process.cwd(), makeId = randomUUID, carrierOf = carrierTokenOf }: PostChangesSetup): PostChanges {
  const allFolder = () => join(hubDataFolderOf(deskNow().chatsFolder), FOLDER_NAME);

  function filesOf(post: Pick<SentPost, "project" | "id">) {
    const folder = join(allFolder(), createHash("sha256").update(JSON.stringify([post.project, post.id])).digest("hex").slice(0, 16));
    return { folder, started: join(folder, "started.json"), stream: join(folder, "stream.jsonl"), log: join(folder, "log.txt"), done: join(folder, "done.json"), lock: join(folder, ".starting") };
  }

  function runArgsOf(desk: ChatDesk, post: SentPost, note: string, runId: string, commands: HouseCommands, change: HousePostChange): string[] {
    const projectFolder = fullFolder(commands.folder);
    const media = commands.posts!.media;
    const folders = { write: [join(projectFolder, media, post.id, change.file)], read: [join(projectFolder, media)] };
    const readyCommand = readyCommandOf(change, post.id);
    const [claude, print, ...rest] = roundArgsOf(
      postChangePromptOf(post, note, change, media),
      makeId(),
      { allowedTools: [`Bash(${readyCommand})`], disallowedTools: ["Task", "Agent", "WebFetch", "WebSearch", "Write"] },
      folderGateSettingsOf(hubFolder, folders.write, folders.read, readyCommand),
      mcpConfigFor({ chatsFolder: desk.chatsFolder, project: post.project, runId, agent: change.agent, folders, unattended: true }, hubFolder),
    );
    // Strict: only the hub's own server loads. Every connected app riding along would cost far more than the job.
    return [claude, print, "--agent", change.agent, "--strict-mcp-config", "--tools", "Read,Edit,Bash", ...rest];
  }

  function start(post: SentPost, { note, again = false }: { note: string; again?: boolean }): void {
    const commands = commandsOf(post.project);
    const change = commands?.posts?.change;
    if (commands === null || change === undefined) return;
    const files = filesOf(post);
    mkdirSync(files.folder, { recursive: true });
    if (!tookStartingLock(files.lock)) return;
    try {
      const before = readJson<StartedChange>(files.started);
      if (before !== null && isGoing(before, files.done)) return;
      if (before?.version === post.version && !again) return;

      const desk = deskNow();
      const runId = makeId();
      const asked = { runId, project: post.project, id: post.id, version: post.version, note, startedAt: desk.now.toISOString() };
      const signedOut = signedOutWait(desk.chatsFolder, desk.now);
      if (signedOut !== null) return writeWhole(files.started, { ...asked, held: signedOut } satisfies StartedChange);
      const limit = limitWaitOf(desk.chatsFolder, desk.now);
      if (limit !== null) return writeWhole(files.started, { ...asked, held: `${limit}. Try again then.` } satisfies StartedChange);
      rememberWindowUse(desk.chatsFolder, readText(files.stream));
      writeFileSync(files.stream, "");
      try {
        const pid = desk.launch({
          runId,
          folder: fullFolder(commands.folder),
          command: runArgsOf(desk, post, note, runId, commands, change),
          environment: chatEnvironment(desk.environment),
          streamFile: files.stream,
          logFile: files.log,
          doneFile: files.done,
          timeoutMs: CHANGE_TIMEOUT_MS,
          notice: null,
          hubLog: hubLogPlaceOf(desk.chatsFolder, post.project, "post change"),
        });
        const carrier = carrierOf(pid);
        writeWhole(files.started, { ...asked, pid, ...(carrier !== null && { carrier }) } satisfies StartedChange);
      } catch (problem) {
        console.error(`Post ${post.id}: the rework couldn't start: ${problem instanceof Error ? problem.message : String(problem)}`);
        writeWhole(files.started, { ...asked, held: WORDS.couldNotStart } satisfies StartedChange);
      }
    } finally {
      rmSync(files.lock, { recursive: true, force: true });
    }
  }

  function isGoing(started: StartedChange, doneFile: string): boolean {
    return started.pid !== undefined && isRunning({ runId: started.runId, pid: started.pid, carrier: started.carrier }, readJson<EndedChat>(doneFile));
  }

  function whyStuck(started: StartedChange, files: ReturnType<typeof filesOf>): string {
    if (started.held !== undefined) return started.held;
    const done = readJson<EndedChat>(files.done);
    const ended = done?.runId === started.runId ? done : null;
    const stream = readText(files.stream);
    const closing = closingWordsOf(stream);
    const verdict = verdictOf(closing);
    if (verdict !== null) return verdict.isReady ? WORDS.notBack : verdict.words;
    if (ended?.stopped === "timeout") return WORDS.outOfTime;
    if (isSignedOutResult(resultLineOf(stream))) return SIGNED_OUT_WORDS;
    if (limitNameOf(`${closing}\n${ended === null ? "" : readText(files.log)}`) !== null) {
      const { chatsFolder, now } = deskNow();
      const limit = limitWaitOf(chatsFolder, now);
      return limit === null ? WORDS.limit : `${WORDS.limit} ${limit}.`;
    }
    return WORDS.stopped;
  }

  function changeOf(post: SentPost): PostChange | null {
    const change = commandsOf(post.project)?.posts?.change;
    if (change === undefined || (post.state !== "changing" && post.state !== "waiting")) return null;
    const files = filesOf(post);
    const started = readJson<StartedChange>(files.started);
    if (post.state === "waiting") return started === null || started.version === post.version ? null : { state: "done", note: started.note };
    if (started === null || started.version !== post.version) return { state: "not started", note: post.note ?? "" };
    const { note } = started;
    if (!isGoing(started, files.done)) return { state: "stuck", note, why: whyStuck(started, files) };
    const readyCommand = readyCommandOf(change, post.id);
    const minutes = Math.max(0, Math.floor((deskNow().now.getTime() - Date.parse(started.startedAt)) / 60_000));
    return { state: "working", note, ...readRun(readText(files.stream), (command) => command.trim() === readyCommand), minutes };
  }

  function lastEndedMs(): number {
    try {
      const ends = readdirSync(allFolder()).map((name) => statSync(join(allFolder(), name, "done.json"), { throwIfNoEntry: false })?.mtimeMs ?? 0);
      return Math.max(0, ...ends);
    } catch {
      return 0;
    }
  }

  function stuckRunOf(post: SentPost): string | null {
    if (changeOf(post)?.state !== "stuck") return null;
    const started = readJson<StartedChange>(filesOf(post).started);
    return started === null || started.held !== undefined ? null : started.runId;
  }

  return { start, changeOf, lastEndedMs, stuckRunOf };
}
