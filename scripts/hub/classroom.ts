// The classroom (step 168): blind A/B tests Keani judges on the phone. One tap
// starts two runs of the same crew agent on the same replayed ask: one as the
// crew normally runs (its agent file, lessons and shelf) and one blank copy on
// the same model with none of that. The hub flips a coin for which is A, keeps
// it in the match's file, and tells the page only after Keani picks. Every pick
// lands in picks.jsonl, and the running score is counted from it.

import { randomInt, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { ownRunPausedWords } from "./claude-login";
import { agentsFolderOf, crewOf } from "./crew";
import { folderGateSettingsOf } from "./folder-gate-settings";
import { carrierTokenOf, chatEnvironment, isRunning, readJson, readText, writeWhole, type ChatDesk, type EndedChat } from "./talk-to-house";

export const CLASS_TESTS_FOLDER = join(import.meta.dirname, "..", "..", "lib", "hub", "classroom", "tests");
export const CLASS_RENDER_SCRIPT = join(import.meta.dirname, "..", "blender", "classroom-render.py");
const RUN_TIMEOUT_MS = 20 * 60 * 1000;
const ANSWER_LETTERS_AT_MOST = 4000;
const ASK_LETTERS_AT_MOST = 600;
/** `from` on tests Keani typed in the app: the only ones the app may remove. */
const ADDED_IN_APP = "Keani, added in the app";
const ADDED_QUESTION = "Which answer is better?";
const TEST_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MATCH_ID = /^[\w-]{1,64}$/;
/** A crew reply closes with lines the hub files on its shelf; they'd give the trained run away. */
const SHELF_LINE = /^\s*(USED|LESSON)\s*:/i;
/** Never these, in either run: each works only with files in its own folder. */
const RUN_DISALLOWED_TOOLS = ["Bash", "WebFetch", "WebSearch", "Task", "Agent", "NotebookEdit"];

/** `at`: when Keani said it, on tests made from chats (step 171) or added in the app; seeded tests have none. `removedAt`: off the list, kept so its answers still show what was asked. */
export type ClassTest = { id: string; agent: string; ask: string; question: string; output: "text" | "image"; from: string; at?: string; removedAt?: string };
export type Side = "a" | "b";
export type Pick = Side | "both-bad";
type StartedRun = { runId: string; pid: number; carrier?: string };
type Match = { id: string; test: string; agent: string; startedAt: string; trained: Side; runs: Record<Side, StartedRun>; picked?: { pick: Pick; at: string } };
/** `object`: the 3D object to turn; `image`: the same object's still picture. */
export type SideShown = { done: boolean; text: string | null; image: string | null; object: string | null };
export type MatchShown = { id: string; test: string; agent: string; ask: string; question: string; output: ClassTest["output"]; running: boolean; sides: Record<Side, SideShown>; pick?: Pick; trained?: Side };
export type Score = { agent: string; trained: number; blank: number; bothBad: number };
/** `added`: Keani typed it in the app, so it can be removed there. */
export type TestShown = Omit<ClassTest, "from" | "at" | "removedAt"> & { added?: true };
export type ClassroomShown = { tests: TestShown[]; score: Score[]; matches: MatchShown[] };

export type ClassroomDoors = {
  testsFolder?: string;
  makeId?: () => string;
  /** True: the trained run is A. */
  coin?: () => boolean;
  carrierOf?: (pid: number) => string | null;
  /** Whether a run is still going; by default its carrier's process is checked. */
  stillGoing?: (run: StartedRun) => boolean;
  blender?: string;
};

export function classroomFolderOf(chatsFolder: string): string {
  return join(hubDataFolderOf(chatsFolder), "classroom");
}

/** Where hub:chat-lessons files the replay tests it makes from Keani's chats. */
export function chatTestsFolderOf(chatsFolder: string): string {
  return join(hubDataFolderOf(chatsFolder), "training", "tests");
}

function isTest(value: unknown): value is ClassTest {
  const test = value as Partial<ClassTest> | null;
  return typeof test?.id === "string" && TEST_ID.test(test.id) && typeof test.agent === "string" && TEST_ID.test(test.agent) && typeof test.ask === "string" && typeof test.question === "string" && (test.output === "text" || test.output === "image") && (test.at === undefined || typeof test.at === "string") && (test.removedAt === undefined || typeof test.removedAt === "string");
}

function testsIn(testsFolder: string): unknown[] {
  if (!existsSync(testsFolder)) return [];
  return readdirSync(testsFolder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => readdirSync(join(testsFolder, entry.name)).filter((name) => name.endsWith(".json")).map((name) => readJson<unknown>(join(testsFolder, entry.name, name))));
}

/** Every seeded test plus those made from chats or added in the app, one JSON file each under <agent>/<id>.json; per agent newest first. A chat test can't take a seeded test's id. */
export function classTestsOf(testsFolder: string = CLASS_TESTS_FOLDER, chatTestsFolder: string | null = null): ClassTest[] {
  return testsEverOf(testsFolder, chatTestsFolder).filter((test) => test.removedAt === undefined);
}

/** The same, with the removed ones: a match names only its test's id, so its ask is read from here. */
function testsEverOf(testsFolder: string = CLASS_TESTS_FOLDER, chatTestsFolder: string | null): ClassTest[] {
  const seeded = testsIn(testsFolder).filter(isTest);
  const taken = new Set(seeded.map((test) => test.id));
  const fromChats = chatTestsFolder === null ? [] : testsIn(chatTestsFolder).filter(isTest).filter((test) => !taken.has(test.id));
  return [...seeded, ...fromChats].sort((one, other) => one.agent.localeCompare(other.agent) || (other.at ?? "").localeCompare(one.at ?? "") || one.id.localeCompare(other.id));
}

function runsFolderOf(chatsFolder: string): string {
  return join(classroomFolderOf(chatsFolder), "runs");
}

function picksFileOf(chatsFolder: string): string {
  return join(classroomFolderOf(chatsFolder), "picks.jsonl");
}

function matchFiles(chatsFolder: string, id: string, side: Side) {
  const folder = join(runsFolderOf(chatsFolder), id);
  return {
    match: join(folder, "match.json"),
    work: join(folder, side),
    stream: join(folder, `${side}.stream.jsonl`),
    log: join(folder, `${side}.log`),
    done: join(folder, `${side}.done.json`),
    render: join(folder, `${side}.render.log`),
    image: join(folder, side, "render.png"),
    object: join(folder, side, "object.glb"),
  };
}

/** The model an agent's file names, so the blank copy runs on the same one; null when it names none. */
export function agentModelOf(claudeHome: string, agent: string): string | null {
  const text = readText(join(agentsFolderOf(claudeHome), `${agent}.md`));
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const model = block === null ? null : /^model:\s*["']?([\w.:-]+)["']?\s*$/m.exec(block[1]);
  return model?.[1] ?? null;
}

/** The same words for both runs: the ask, the folder to keep to, and what to hand back. */
export function classPromptOf(test: ClassTest, folder: string): string {
  return [
    `Keani's ask: "${test.ask}"`,
    "",
    `Work only inside this folder: ${folder}. Don't read or change anything outside it.`,
    test.output === "image"
      ? "Write one file there, model.py: a Blender Python (bpy) script that builds the object in an empty scene. No camera, lights, rendering or saving: the hub renders every run the same way. Give materials plain colours or picture textures, not colours made by nodes: Keani also turns the object live on a phone, and those don't carry over."
      : "Answer in plain words: what you think Keani means, and what you'd do about it. Don't change any files.",
  ].join("\n");
}

/** The words that start one run: headless, on the same model, kept to its own folder. `agent` null is the blank copy. */
export function classRunArgsOf(prompt: string, agent: string | null, model: string | null, sessionId: string, gateSettings: string): string[] {
  return [
    "claude",
    "-p",
    ...(agent === null ? [] : ["--agent", agent]),
    ...(model === null ? [] : ["--model", model]),
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "manual",
    "--settings",
    gateSettings,
    "--session-id",
    sessionId,
    "--disallowedTools",
    ...RUN_DISALLOWED_TOOLS,
    "--",
    prompt,
  ];
}

/**
 * An image test renders model.py once the run ends, inside the same carried command, so the picture and the 3D
 * object are made even with the phone closed. Blender's words go to their own log, never into the run's stream.
 */
export function withRender(claudeArgs: readonly string[], blender: string, renderScript: string, renderLog: string): string[] {
  const script = 'b="$1"; r="$2"; l="$3"; shift 3; "$@"; code=$?; if [ -f model.py ]; then "$b" --background --factory-startup --python-exit-code 1 --python "$r" -- model.py render.png object.glb >"$l" 2>&1; fi; exit $code';
  return ["sh", "-c", script, "sh", blender, renderScript, renderLog, ...claudeArgs];
}

function blenderOf(environment: Record<string, string | undefined>): string {
  const homebrew = "/opt/homebrew/bin/blender";
  return environment.BLENDER ?? (existsSync(homebrew) ? homebrew : "blender");
}

function readMatch(chatsFolder: string, id: string): Match | null {
  return MATCH_ID.test(id) ? readJson<Match>(matchFiles(chatsFolder, id, "a").match) : null;
}

/** The matches Keani hasn't judged yet, newest first. */
function openMatchesOf(chatsFolder: string): Match[] {
  const folder = runsFolderOf(chatsFolder);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .map((id) => readMatch(chatsFolder, id))
    .filter((match): match is Match => match !== null && match.picked === undefined)
    .sort((one, other) => other.startedAt.localeCompare(one.startedAt));
}

function goingByCarrier(run: StartedRun): boolean {
  return isRunning(run, null);
}

/** Starts the trained and blank runs for test `testId` without waiting for either. Only on Keani's tap. */
export function startClassTest(desk: ChatDesk, testId: unknown, doors: ClassroomDoors = {}): { started: true; match: string } | { started: false; reason: string } {
  const { testsFolder, makeId = randomUUID, coin = () => randomInt(2) === 0, carrierOf = carrierTokenOf, blender = blenderOf(desk.environment) } = doors;
  const test = classTestsOf(testsFolder, chatTestsFolderOf(desk.chatsFolder)).find((each) => each.id === testId);
  if (test === undefined) return { started: false, reason: "That test isn't in the classroom." };
  // One at a time per person, so nobody's tests pile up while someone else's still waits.
  if (openMatchesOf(desk.chatsFolder).some((match) => match.agent === test.agent)) return { started: false, reason: "Judge the last test first." };
  const paused = ownRunPausedWords(desk.chatsFolder, desk.now);
  if (paused !== null) return { started: false, reason: paused };
  const id = makeId();
  const trained: Side = coin() ? "a" : "b";
  const model = agentModelOf(desk.claudeHome, test.agent);
  const shelf = join(hubDataFolderOf(desk.chatsFolder), "crew-school", test.agent);
  const runs = {} as Record<Side, StartedRun>;
  try {
    for (const side of ["a", "b"] as const) {
      const files = matchFiles(desk.chatsFolder, id, side);
      mkdirSync(files.work, { recursive: true });
      const work = realpathSync(files.work);
      const isTrained = side === trained;
      const gate = folderGateSettingsOf(process.cwd(), [work], isTrained && existsSync(shelf) ? [shelf] : []);
      const claude = classRunArgsOf(classPromptOf(test, work), isTrained ? test.agent : null, model, makeId(), gate);
      const runId = makeId();
      const pid = desk.launch({
        runId,
        folder: work,
        command: test.output === "image" ? withRender(claude, blender, CLASS_RENDER_SCRIPT, files.render) : claude,
        environment: chatEnvironment(desk.environment),
        streamFile: files.stream,
        logFile: files.log,
        doneFile: files.done,
        timeoutMs: RUN_TIMEOUT_MS,
        notice: null,
        hubLog: hubLogPlaceOf(desk.chatsFolder, "classroom", `classroom ${test.id}`),
      });
      const carrier = carrierOf(pid);
      runs[side] = { runId, pid, ...(carrier !== null && { carrier }) };
    }
  } catch {
    return { started: false, reason: "The test couldn't be started." };
  }
  writeWhole(matchFiles(desk.chatsFolder, id, "a").match, { id, test: test.id, agent: test.agent, startedAt: desk.now.toISOString(), trained, runs } satisfies Match);
  return { started: true, match: id };
}

function closingWordsOf(streamText: string): string {
  for (const line of streamText.split("\n").reverse()) {
    if (!line.includes('"type":"result"')) continue;
    try {
      const entry = JSON.parse(line) as { type?: string; result?: unknown; is_error?: unknown };
      // A run that failed closes with Claude's error, which is no answer to judge.
      if (entry.is_error === true) return "";
      if (entry.type === "result" && typeof entry.result === "string") return entry.result;
    } catch {
      continue;
    }
  }
  return "";
}

/** The run's answer as Keani reads it: no shelf lines, no sign of which run it was. */
export function answerWordsOf(closingWords: string): string {
  return closingWords
    .split("\n")
    .filter((line) => !SHELF_LINE.test(line))
    .join("\n")
    .trim()
    .slice(0, ANSWER_LETTERS_AT_MOST);
}

function sideShownOf(chatsFolder: string, match: Match, side: Side, test: ClassTest | undefined, stillGoing: (run: StartedRun) => boolean): SideShown {
  const files = matchFiles(chatsFolder, match.id, side);
  const ended = readJson<EndedChat>(files.done);
  const done = ended?.runId === match.runs[side].runId || !stillGoing(match.runs[side]);
  if (!done) return { done, text: null, image: null, object: null };
  if (test?.output === "image") {
    const address = `/api/class-tests/${match.id}/${side}`;
    const image = existsSync(files.image) ? `${address}.png` : null;
    const object = existsSync(files.object) ? `${address}.glb` : null;
    return { done, text: image === null && object === null ? "Nothing came out of this run." : null, image, object };
  }
  const words = answerWordsOf(closingWordsOf(readText(files.stream)));
  return { done, text: words === "" ? "This run ended without an answer." : words, image: null, object: null };
}

function matchShownOf(chatsFolder: string, match: Match, tests: readonly ClassTest[], stillGoing: (run: StartedRun) => boolean): MatchShown {
  const test = tests.find((each) => each.id === match.test);
  const sides = { a: sideShownOf(chatsFolder, match, "a", test, stillGoing), b: sideShownOf(chatsFolder, match, "b", test, stillGoing) };
  return {
    id: match.id,
    test: match.test,
    agent: match.agent,
    ask: test?.ask ?? "",
    question: test?.question ?? "",
    output: test?.output ?? "text",
    running: !sides.a.done || !sides.b.done,
    sides,
    // Which run was trained stays on the hub until Keani has picked.
    ...(match.picked !== undefined && { pick: match.picked.pick, trained: match.trained }),
  };
}

type PickLine = { at: string; match: string; agent: string; test: string; pick: Pick; winner: "trained" | "blank" | "both-bad" };

function picksOf(chatsFolder: string): PickLine[] {
  return readText(picksFileOf(chatsFolder))
    .split("\n")
    .flatMap((line) => {
      try {
        const pick = JSON.parse(line) as Partial<PickLine>;
        return typeof pick.agent === "string" && (pick.winner === "trained" || pick.winner === "blank" || pick.winner === "both-bad") ? [pick as PickLine] : [];
      } catch {
        return [];
      }
    });
}

/** Trained wins, blank wins and both bad, per agent that has a test (and any that had one before). */
export function scoreOf(chatsFolder: string, tests: readonly ClassTest[]): Score[] {
  const score = new Map<string, Score>();
  const of = (agent: string) => score.get(agent) ?? score.set(agent, { agent, trained: 0, blank: 0, bothBad: 0 }).get(agent)!;
  for (const test of tests) of(test.agent);
  for (const pick of picksOf(chatsFolder)) {
    const row = of(pick.agent);
    if (pick.winner === "trained") row.trained += 1;
    else if (pick.winner === "blank") row.blank += 1;
    else row.bothBad += 1;
  }
  return [...score.values()].sort((one, other) => one.agent.localeCompare(other.agent));
}

/** What the classroom shows: the tests, the board, and every match waiting on Keani, newest first; `judged` adds the one just picked, revealed. */
export function classroomOf(chatsFolder: string, doors: ClassroomDoors = {}, judged: string | null = null): ClassroomShown {
  const testsEver = testsEverOf(doors.testsFolder, chatTestsFolderOf(chatsFolder));
  const tests = testsEver.filter((test) => test.removedAt === undefined);
  const stillGoing = doors.stillGoing ?? goingByCarrier;
  const justJudged = judged === null ? null : readMatch(chatsFolder, judged);
  const matches = [...(justJudged === null ? [] : [justJudged]), ...openMatchesOf(chatsFolder)];
  return {
    tests: tests.map(({ id, agent, ask, question, output, from }) => ({ id, agent, ask, question, output, ...(from === ADDED_IN_APP && { added: true as const }) })),
    score: scoreOf(chatsFolder, tests),
    matches: matches.map((match) => matchShownOf(chatsFolder, match, testsEver, stillGoing)),
  };
}

/** Saves a test Keani typed for `member`. It only joins the list: nothing runs until Keani taps Run. */
export function addClassTest(desk: ChatDesk, member: unknown, ask: unknown, doors: ClassroomDoors = {}): [number, unknown] {
  const { chatsFolder } = desk;
  if (typeof member !== "string" || !TEST_ID.test(member) || !crewOf(desk.claudeHome).some((agent) => agent.name === member)) return [404, { reason: "That person isn't on the crew." }];
  const words = typeof ask === "string" ? ask.trim() : "";
  if (words === "") return [400, { reason: "Type a question first." }];
  if (words.length > ASK_LETTERS_AT_MOST) return [400, { reason: `That's ${words.length} letters. Keep it to ${ASK_LETTERS_AT_MOST}.` }];
  // A double tap, or a second try after the answer got lost, finds the first one already saved.
  const saved = classTestsOf(doors.testsFolder, chatTestsFolderOf(chatsFolder)).some((test) => test.from === ADDED_IN_APP && test.agent === member && test.ask === words);
  if (!saved) {
    const test: ClassTest = { id: `added-${(doors.makeId ?? randomUUID)()}`, agent: member, ask: words, question: ADDED_QUESTION, output: "text", from: ADDED_IN_APP, at: desk.now.toISOString() };
    try {
      saveChatTest(chatsFolder, test);
    } catch {
      return [500, { reason: "The test couldn't be saved. Try again." }];
    }
  }
  return [200, classroomOf(chatsFolder, doors)];
}

/** Takes a test Keani added off the list. Its file stays, marked, so its answers and picks keep their question. */
export function removeClassTest(chatsFolder: string, testId: unknown, now: Date, doors: ClassroomDoors = {}): [number, unknown] {
  const test = classTestsOf(doors.testsFolder, chatTestsFolderOf(chatsFolder)).find((each) => each.id === testId);
  if (test === undefined) return [404, { reason: "That test isn't here anymore." }];
  if (test.from !== ADDED_IN_APP) return [403, { reason: "Only tests you added can be removed." }];
  if (classroomOf(chatsFolder, doors).matches.some((match) => match.test === test.id && match.running)) return [409, { reason: "It's running. Wait for both answers first." }];
  try {
    saveChatTest(chatsFolder, { ...test, removedAt: now.toISOString() });
  } catch {
    return [500, { reason: "The test couldn't be removed. Try again." }];
  }
  return [200, classroomOf(chatsFolder, doors)];
}

function saveChatTest(chatsFolder: string, test: ClassTest): void {
  const folder = join(chatTestsFolderOf(chatsFolder), test.agent);
  mkdirSync(folder, { recursive: true });
  writeWhole(join(folder, `${test.id}.json`), test);
}

/** Keani's pick for a finished match: saved once, then the reveal. */
export function pickClassTest(chatsFolder: string, matchId: unknown, pick: unknown, now: Date, doors: ClassroomDoors = {}): [number, unknown] {
  if (typeof matchId !== "string" || (pick !== "a" && pick !== "b" && pick !== "both-bad")) return [400, { reason: "Pick A, B or both bad." }];
  const match = readMatch(chatsFolder, matchId);
  if (match === null) return [404, { reason: "That test isn't here anymore." }];
  if (match.picked !== undefined) return [409, { reason: "This one's already judged." }];
  const tests = testsEverOf(doors.testsFolder, chatTestsFolderOf(chatsFolder));
  if (matchShownOf(chatsFolder, match, tests, doors.stillGoing ?? goingByCarrier).running) return [409, { reason: "Wait for both runs to finish." }];
  const at = now.toISOString();
  writeWhole(matchFiles(chatsFolder, match.id, "a").match, { ...match, picked: { pick, at } } satisfies Match);
  const winner = pick === "both-bad" ? "both-bad" : pick === match.trained ? "trained" : "blank";
  mkdirSync(classroomFolderOf(chatsFolder), { recursive: true });
  appendFileSync(picksFileOf(chatsFolder), `${JSON.stringify({ at, match: match.id, agent: match.agent, test: match.test, pick, winner } satisfies PickLine)}\n`);
  return [200, classroomOf(chatsFolder, doors, match.id)];
}

/** A run's picture or 3D object, or null: only ever <match>/<a|b>.<png|glb> under the classroom's runs. */
export function classFileOf(chatsFolder: string, path: string): { bytes: Buffer; type: ".png" | ".glb" } | null {
  const named = /^([\w-]{1,64})\/(a|b)(\.png|\.glb)$/.exec(path);
  if (named === null) return null;
  const files = matchFiles(chatsFolder, named[1], named[2] as Side);
  const type = named[3] as ".png" | ".glb";
  const file = type === ".png" ? files.image : files.object;
  return existsSync(file) ? { bytes: readFileSync(file), type } : null;
}
