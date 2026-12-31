// The hub on the phone (step 61): a small web server that gives the phone page a
// thin JSON layer over the same functions hub:chat uses. It can approve commands
// on the Mac, so it is locked down: it binds only loopback or a Tailscale
// address, every /api call needs the pairing cookie, and the Host and Origin
// headers must name the server itself (DNS rebinding and cross-site posts).

import { clockJobStillRunning, clockStateFileOf, MONEY_SCRIPT, SCHOOL_SCRIPT, readClockState, type ClockJob, type ClockRunning } from "./crew-clock";
import { startStudyNow, studyNowOf, type StudyNowDoors } from "./study-now";
import { MEDIA_WORDS, mediaThumbOf, mediaToSend, takeInMedia, type MediaToSend } from "./chat-media";
import { crewOf } from "./crew";
import { runShowOf } from "./run-show";
import { phonePosts } from "./phone-posts";
import { NOTE_MAX_LENGTH } from "../../lib/decisions/words";
import { postChanges } from "./post-changes";
import { postAnswers } from "./post-answers";
import { POST_NEWS_EVERY_MS, tellNewPosts } from "./post-news";
import { projectsWithCommands } from "../../lib/hub/real-feeds";
import { projectCardOf } from "./project-card";
import { phonePulseReadOf, pulsePushOf, pulsesFileOf, readPulses } from "./pulse";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { readAheadForSearch } from "./crew-notebook";
import { fixedPushOf, reportsOf } from "../../lib/hub/issue-status";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { BlockList, isIP } from "node:net";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { PLAN_FILE, projectPlanOf } from "../../lib/hub/plans-on-disk";
import { foldersToMoveIn, foldersToSwapIn, liveStreet, moveIn, moveOut, swapHouse, type Moving } from "../../lib/hub/street-file";
import type { StepName } from "../../lib/village/clipboard";
import { isForSale, type BuildName } from "../../lib/village/houses";
import {
  answerHouseApproval,
  chatOfHouse,
  houseRunOf,
  lastReplyShortOf,
  PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE,
  PICTURES_TOO_BIG_TOGETHER_WORDS,
  type HouseRun,
  runParallel,
  screenshotOf,
  sendToHouse,
  stopHouseChat,
  terminalOpener,
  type Answering,
  type ChatDesk,
  type FullViewOpener,
  type PendingApproval,
} from "./talk-to-house";
import { answerHallHandoff } from "./hall-handoff";
import { hallNotesOf } from "./hall-notes";
import { startWorkshopFix, withWorkshopHouse, workshopOf } from "./workshop";
import { phoneFixesOf } from "./phone-fixes";
import { fixesWaitingSince, fixWaitingPushOf } from "../../lib/hub/fix-chats";
import type { FixModeDoors } from "./fix-mode";
import { deskNowOf, sendToDesk, stopDesk } from "./desk";
import { privateChatsOf, sendPrivately } from "./private-chat";
import { addHallIdea, addHallPicture, hallNameOf, hallNowOf, hallPictureOf, keepHallTopic, newHallTopic, openHallFullView, openHallTopic, reactToHallLine, sendToHall, stopHall, type HallOptions, type HallSwitchOutcome } from "./hall";
import { approvalRiskOf, type ApprovalRisk } from "./approval-risk";
import { hubActionDoors, phoneActions, type PhoneActionDoors } from "./phone-actions";
import { APPROVAL_TIMEOUT_MS, approvalsOf } from "./chat-approvals";
import { readOfAsync } from "./chat-read";
import { FILE_BYTES_SERVED_AT_MOST, learningFileOf, phoneLearningCallOf, schoolFolderOf } from "./phone-learning";
import { artPathOf, artPictureOf, phoneArtAnswerOf } from "./phone-art";
import { phoneReadOf } from "./phone-reads";
import { WHITEBOARD_SEEN_FILE, madeFileOf, markWhiteboardSeen, seenAtIn, whiteboardOf } from "./whiteboard";
import { phoneMoneyOf, phoneMoneyReadOf } from "./phone-money";
import { goodEndingsIn, goodMoneyEndingsIn, ringActivityOf } from "../../lib/hub/ring-activity";
import { moneyFolderFrom } from "../../lib/money/lanes";
import { unpinLink } from "./pinned-link";
import { phoneMailCall } from "./phone-mail";
import { phoneLockOf, type PhoneLock } from "./phone-lock";
import { RESUME_FILE_BYTES_AT_MOST, resumeFileOf, wordsOfFile } from "./resume-page";
import { addPerson, advanceResumes, changePerson, deletePerson, personFolderOf, personOf, readPerson, resumePeople, startAnswer, startResume } from "./resume-tool";
import { addClassTest, classFileOf, classroomOf, pickClassTest, removeClassTest, startClassTest } from "./classroom";
import { restingNow } from "./window-budget";
import { crewRunPausedWords, SIGNED_OUT_PUSH, shouldTellSignedOut, signedOutNow } from "./claude-login";
import { SIGNED_OUT_NOTICE } from "../../lib/hub/signed-out";
import { crewMovesTodayOf, movesFolderOf } from "./crew-moves";
import { jobEndOf, jobOutcomesOf, logJobEnd, startClockScript } from "./job-ends";
import { debriefsNowOf, putDebriefBack } from "./crew-debrief";
import { leadsTodayOf } from "../crew/lead-log";
import { HEAR_BYTES_AT_MOST, VoiceNotReady, voiceOf, type HearRound, type Voice } from "./voice";
import type { Previews } from "./phone-preview";
import { addToRing, readRing, removeFromRing, ringCandidatesOf, ringProjectsOf } from "../../lib/hub/ring";
import { projectLinesOf, type ProjectLines } from "../../lib/hub/project-lines";
import { ringDetailOf } from "../../lib/hub/ring-detail";
import { finishedStepOf } from "./plan-history";
import { phoneUsageOf } from "./phone-usage";
import { crewBodiesOf, frameFileOf, isCrewAgent, isObjectName, objectFileOf, queueObjectBuild } from "../../lib/hub/object-build";
import { startObjectBuilds } from "./object-builder";
import { settingsOf, switchCrewClock, switchCrewRule, type CrewClockDoors } from "../../lib/hub/settings";
import { commandRun, launchAgentsFolderOf } from "./hub-agent";
import { FROZEN_PROJECTS_VARIABLE, frozenProjects } from "./improve-round";
import { approvalNudger, pushKeeperOf, subscriptionFrom, type PushKeeper, type PushPayload, type WaitingApproval } from "./push";

export const PHONE_PORT = 4180;
export const PHONE_HOST = "127.0.0.1";
export const TOKEN_FILE_NAME = "phone-token";
export const COOKIE_NAME = "hub_phone";
export const PAIR_CODE_FILE_NAME = "phone-pair-code";
export const PAIR_CODE_MINUTES = 10;
/** Wrong codes a code takes before it is locked; a new code starts over. */
export const PAIR_CODE_TRIES = 5;
const COOKIE_DAYS = 365;
/** A send carries at most the widget's 20000 letters; anything past this is not a chat call. */
const BODY_BYTES_AT_MOST = 128 * 1024;
// Base64 is 4/3 the size, plus room for the words and the JSON around them.
const HALL_ATTACH_BODY_BYTES_AT_MOST = Math.ceil((PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE * 4) / 3) + 64 * 1024;
/** How often the server looks for waiting approvals to push to the phone. */
export const PUSH_CHECK_EVERY_MS = 5000;
/** The setting that names the HTTPS address `tailscale serve` gives the hub, like --served-name. */
export const SERVED_NAME_VARIABLE = "HUB_SERVED_NAME";

const allowedAddresses = new BlockList();
allowedAddresses.addSubnet("127.0.0.0", 8, "ipv4");
allowedAddresses.addAddress("::1", "ipv6");
allowedAddresses.addSubnet("100.64.0.0", 10, "ipv4");
allowedAddresses.addSubnet("fd7a:115c:a1e0::", 48, "ipv6");

/** Why `host` may not be bound, or null when it may: loopback, or a Tailscale address. */
export function hostRefusal(host: string): string | null {
  const family = isIP(host);
  if (family === 0) return `--host takes an IP address, not "${host}".`;
  if (host.includes("%")) return `--host takes an address without a %zone, not "${host}".`;
  if (allowedAddresses.check(host, family === 4 ? "ipv4" : "ipv6")) return null;
  return `${host} isn't loopback or a Tailscale address (100.64.0.0/10, fd7a:115c:a1e0::/48), so the phone hub won't listen there.`;
}

/** An IPv6 address in the short lowercase form a browser puts in its Host header; anything else as given. */
export function normalHost(host: string): string {
  return isIP(host) === 6 ? new URL(`http://[${host}]`).hostname.slice(1, -1) : host;
}

function isLoopback(host: string): boolean {
  return normalHost(host) === "::1" || host.startsWith("127.");
}

/** "127.0.0.1:4180", or "[::1]:4180": how the host and port are written in a URL and a Host header. */
export function hostAndPort(host: string, port: number): string {
  return `${isIP(host) === 6 ? `[${normalHost(host)}]` : host}:${port}`;
}

export function pairLinkOf(host: string, port: number, token: string): string {
  return `http://${hostAndPort(host, port)}/pair#${token}`;
}

/** The pairing token's file: next to the hub's record and chat notes, which git ignores. */
export function tokenFileOf(databasePath: string): string {
  return join(dirname(databasePath), TOKEN_FILE_NAME);
}

/** Written to a fresh 0600 draft and renamed over: a mode only applies to a file being created. */
export function writePrivately(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.draft`;
  writeFileSync(draft, text, { mode: 0o600 });
  chmodSync(draft, 0o600);
  renameSync(draft, file);
}

export function newToken(tokenFile: string): string {
  const token = randomBytes(32).toString("base64url");
  writePrivately(tokenFile, `${token}\n`);
  return token;
}

export function readToken(tokenFile: string): string | null {
  try {
    const token = readFileSync(tokenFile, "utf8").trim();
    return token === "" ? null : token;
  } catch {
    return null;
  }
}

/** The token, made private first when others could read its file. */
export function tokenOrNew(tokenFile: string): string {
  const token = readToken(tokenFile);
  if (token === null) return newToken(tokenFile);
  if ((statSync(tokenFile).mode & 0o077) !== 0) {
    chmodSync(tokenFile, 0o600);
    console.error(`${tokenFile} could be read by other users; it's private (600) now.`);
  }
  return token;
}

/** Equal in constant time: both sides are hashed first, so their lengths never show either. */
export function sameSecret(given: string, expected: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

// ---- the pair code: for the Home Screen app, which can't open the pair link (it has its own cookies)

/** The pair code's file, next to the token. `hub:phone -- pair` writes it; the running server reads it on every try. */
export function pairCodeFileOf(tokenFile: string): string {
  return join(dirname(tokenFile), PAIR_CODE_FILE_NAME);
}

/** `id` tells codes apart, so a lockout or a use ends that code and never the next one. */
export type PairCode = { id: string; code: string; expiresAt: number };

export function newPairCode(codeFile: string, now: number = Date.now()): PairCode {
  const made: PairCode = { id: randomBytes(8).toString("hex"), code: String(randomInt(0, 1_000_000)).padStart(6, "0"), expiresAt: now + PAIR_CODE_MINUTES * 60_000 };
  writePrivately(codeFile, `${JSON.stringify(made)}\n`);
  return made;
}

function readPairCode(codeFile: string): PairCode | null {
  try {
    const read: unknown = JSON.parse(readFileSync(codeFile, "utf8"));
    if (typeof read !== "object" || read === null) return null;
    const { id, code, expiresAt } = read as Record<string, unknown>;
    return typeof id === "string" && typeof code === "string" && /^\d{6}$/.test(code) && typeof expiresAt === "number" ? { id, code, expiresAt } : null;
  } catch {
    return null;
  }
}

/** Trades the current pair code once: in time, before PAIR_CODE_TRIES wrong ones, and never again after. */
export function pairCodeKeeper(codeFile: string, now: () => number = Date.now): { trade: (given: string) => boolean } {
  const ended = new Set<string>();
  const wrongTries = new Map<string, number>();

  function end(code: PairCode): void {
    ended.add(code.id);
    wrongTries.delete(code.id);
    // Gone from disk too, so a restarted server can't take it again; a newer code is left alone.
    if (readPairCode(codeFile)?.id === code.id) rmSync(codeFile, { force: true });
  }

  return {
    trade(given) {
      const current = readPairCode(codeFile);
      // Compared even with no live code, so a try takes the same time whatever the state.
      const matches = sameSecret(given, current?.code ?? "------");
      if (current === null || ended.has(current.id) || now() > current.expiresAt) return false;
      if (matches) {
        end(current);
        return true;
      }
      const tries = (wrongTries.get(current.id) ?? 0) + 1;
      wrongTries.set(current.id, tries);
      if (tries >= PAIR_CODE_TRIES) end(current);
      return false;
    },
  };
}

/** The cookie a paired phone carries: derived from the token, so a new token signs every phone out. */
export function cookieValueOf(token: string): string {
  return createHmac("sha256", token).update("agent-hub phone cookie").digest("base64url");
}

export function cookieOf(header: string | undefined, name: string = COOKIE_NAME): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export function hasPairedCookie(cookieHeader: string | undefined, token: string | null): boolean {
  const given = cookieOf(cookieHeader);
  return token !== null && given !== null && sameSecret(given, cookieValueOf(token));
}

/** The Host headers the server answers to: its own address, plus localhost when bound to loopback. */
export function allowedHostsOf(host: string, port: number): string[] {
  return [hostAndPort(host, port), ...(isLoopback(host) ? [`localhost:${port}`] : [])];
}

/**
 * Why `name` can't be the hub's served name, or null when it can: a tailnet
 * name (`tailscale serve` only makes certificates for *.ts.net), proxied to a
 * hub on loopback, which is where `tailscale serve` sends it.
 */
export function servedNameRefusal(name: string, host: string): string | null {
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:\d{2,5})?$/.test(name)) return `--served-name takes the tailnet name tailscale serve uses, like mac.tailnet.ts.net, not "${name}".`;
  if (!isLoopback(host)) return "--served-name needs the hub on loopback (the default --host), where tailscale serve sends it.";
  return null;
}

/**
 * Why a request is refused before it is read: a Host that isn't the server, or a POST from another origin.
 * Through the served name the page is on HTTPS, so its origin is https://<served name>.
 */
export function headerRefusal(method: string, hostHeader: string | undefined, originHeader: string | undefined, allowedHosts: readonly string[], servedName: string | null = null): string | null {
  const host = hostHeader?.toLowerCase();
  const served = servedName !== null && host === servedName;
  if (host === undefined || (!served && !allowedHosts.includes(host))) return "That address isn't this phone hub.";
  const origin = `${served ? "https" : "http"}://${host}`;
  if (method !== "GET" && method !== "HEAD" && originHeader?.toLowerCase() !== origin) return "That request didn't come from the phone page.";
  return null;
}

/**
 * The requests the phone was shown, per house, and which cut ones it opened.
 * Allow approves the whole request, so a cut one can't be allowed until its
 * whole text has been fetched once (step 63b), here as well as on the page.
 */
export type ShownRequests = Map<string, Map<string, { truncated: boolean; opened: boolean }>>;

export function rememberShown(shown: ShownRequests, project: string, approvals: readonly PendingApproval[]): void {
  const before = shown.get(project);
  shown.set(project, new Map(approvals.map((request) => [request.id, { truncated: "truncated" in request, opened: before?.get(request.id)?.opened ?? false }])));
}

/** Why the phone may not give this answer, or null when it may. */
export function answerRefusal(shown: ShownRequests, project: string, id: string, choice: string): string | null {
  const request = shown.get(project)?.get(id);
  if (request === undefined) return "That request isn't the one on your screen.";
  if (choice === "allow" && request.truncated && !request.opened) return "Open the whole request before you allow it.";
  return null;
}

/**
 * The phone's Allow all: allows each of `ids` still waiting that is on the screen, everyday (not risky) and shown whole.
 * Risky ones are left for their own press and hold.
 */
export function allowEverydayAsks(desk: ChatDesk, shown: ShownRequests, project: string, ids: readonly string[]): { allowed: number; left: number } {
  const waiting = chatOfHouse(desk, project).approvals;
  let allowed = 0;
  for (const request of waiting) {
    if (!ids.includes(request.id) || request.risk === "risky" || "truncated" in request) continue;
    if (answerRefusal(shown, project, request.id, "allow") !== null) continue;
    if (answerHouseApproval(desk, project, request.id, "allow").answered) {
      shown.get(project)?.delete(request.id);
      allowed += 1;
    }
  }
  return { allowed, left: waiting.length - allowed };
}

/** How a card looks (step 65's rules): a risky one says why in one line, and Allow takes a press and hold. */
export type RiskLook = { risk: ApprovalRisk; why?: string };

function riskyWhyOf(tool: string, input: Record<string, unknown>): string {
  if (/delete|remove/i.test(tool)) return "It deletes something.";
  if (tool !== "Bash") return "It writes outside this house's folder.";
  const command = typeof input.command === "string" ? input.command : "";
  if (/\bgit\s+push\b/.test(command)) return "It pushes to GitHub.";
  if (/(^|[\s;&|])rm\s/.test(command)) return "It deletes files.";
  return "It runs a command that can change things.";
}

export function riskLookOf(tool: string, input: Record<string, unknown>, folder: string): RiskLook {
  const risk = approvalRiskOf(tool, input, folder);
  return risk === "risky" ? { risk, why: riskyWhyOf(tool, input) } : { risk };
}

/** A request the hub can't find the tool of any more is shown as risky: the look never makes Allow easier by guessing. */
const UNKNOWN_LOOK: RiskLook = { risk: "risky", why: "The hub couldn't tell what it touches." };

/** What the phone sees of a request: a cut one without its whole text, which it fetches on its own. */
export function phoneApprovalOf(request: PendingApproval, look?: RiskLook): { id: string; words: string; plain: string; truncated?: true } & Partial<RiskLook> {
  const shown = "truncated" in request ? { id: request.id, words: request.words, plain: request.plain, truncated: true as const } : { id: request.id, words: request.words, plain: request.plain };
  return look === undefined ? shown : { ...shown, ...look };
}

/** The houses other than `project` that wait on the owner: the chat's Back badge (step 61e). */
export function othersNeedingYou(cards: readonly HouseCard[], project: string): string[] {
  return cards.filter((card) => card.light === "needs-you" && card.project !== project).map((card) => card.project);
}

export type HouseLight = "needs-you" | "working" | "idle" | "dark";

function isFolder(path: string | undefined): boolean {
  if (path === undefined) return false;
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export type PlanSteps = { done: number; total: number } | null;

/** `working` is what the crew is at while a reply runs ("Using Read"), for the street's little icon over the house (step 76b). */
export type HouseCard = { project: string; build: BuildName; light: HouseLight; answering: Answering | null; lastAgent: Answering | null; steps: PlanSteps; working: string | null; doing?: string | null };

/** The clock job going right now, or null once its process is gone (the clock only notices at its next tick). */
export function clockJobNow(chatsFolder: string, isAlive: (pid: number) => boolean = processIsAlive): ClockJob | null {
  return clockRunNow(chatsFolder, isAlive)?.job ?? null;
}

/** The same job with when it started. */
export function clockRunNow(chatsFolder: string, isAlive: (pid: number) => boolean = processIsAlive): ClockRunning | null {
  const running = readClockState(clockStateFileOf(chatsFolder)).running;
  if (running === null) return null;
  return running.pid !== null && !isAlive(running.pid) ? null : running;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The road's words for a clock job that has no house of its own to light up. */
export function crewOutWordsOf(job: ClockJob | null): string | null {
  if (job?.kind !== "script") return null;
  if (job.script === "money:run") return "The money crew is out.";
  if (job.script === "crew:school") return "Crew school is in.";
  if (job.script === "crew:pulse") return null;
  return "Outreach is going out.";
}

/** What a busy house's crew is on: the plan steps a Parallel run marked current, or a polish round in its side copy. */
export function doingWordsOf(parallel: boolean, round: boolean, currentSteps: readonly string[]): string | null {
  if (parallel) return currentSteps.length === 0 ? "building" : `building ${currentSteps.length === 1 ? "step" : "steps"} ${currentSteps.slice(0, 3).join(", ")}`;
  return round ? "polishing a side copy" : null;
}

function currentStepsOf(project: string, folder: string): string[] {
  const { plan } = projectPlanOf(project, folder);
  return typeof plan === "string" ? [] : plan.steps.filter((step) => step.state === "current").map((step) => String(step.number));
}

/** The buzz when a house's run ends: one per run, never for the run that was already over when the hub started. */
export function donePushOf(project: string, run: HouseRun, short: string | null = null): PushPayload {
  const who = run.parallel ? "The build" : `${run.agent.charAt(0).toUpperCase()}${run.agent.slice(1)}`;
  const ended = run.ended;
  if (ended?.stopped !== undefined) return { title: `${project}: ${who} stopped`, body: ended.stopped === "timeout" ? "It ran out of time. Tap to see how far it got." : "Stopped. Tap to see how far it got.", house: project };
  if (ended !== null && ended.exitCode !== 0) return { title: `${project}: ${who} hit a problem`, body: "Tap to see what happened.", house: project };
  return { title: `${project}: ${who} is done`, body: short ?? (run.parallel ? "Tap to see what got built." : "Tap to read the reply."), house: project };
}

const readSteps = new Map<string, { stamp: string; steps: PlanSteps }>();

/** The places projectPlanOf tries, stamped by size and time: the home screen asks every few seconds, so a plan is parsed again only once it changes. */
function planStampOf(folder: string): string {
  return [join(folder, PLAN_FILE), join(folder, "docs", PLAN_FILE)]
    .map((path) => {
      const facts = statSync(path, { throwIfNoEntry: false });
      return facts === undefined ? "-" : `${facts.size}@${facts.mtimeMs}`;
    })
    .join("|");
}

/** How far the house's plan has got (the street's houses grow with it, step 61f); null with no plan or no steps. */
export function planStepsOf(project: string, folder: string): PlanSteps {
  const stamp = planStampOf(folder);
  const known = readSteps.get(folder);
  if (known?.stamp === stamp) return known.steps;
  const { plan } = projectPlanOf(project, folder);
  const steps = typeof plan === "string" || plan.steps.length === 0 ? null : { done: plan.steps.filter((step) => step.state === "done").length, total: plan.steps.length };
  readSteps.set(folder, { stamp, steps });
  return steps;
}

const lastDoneSteps = new Map<string, { stamp: string; step: StepName | null }>();

/** The plan's last done step, for the phone's opened plan rows (step 70); parsed again only once PLAN.md changes. */
export function lastDoneStepOf(project: string, folder: string): StepName | null {
  const stamp = planStampOf(folder);
  const known = lastDoneSteps.get(folder);
  if (known?.stamp === stamp) return known.step;
  const { plan } = projectPlanOf(project, folder);
  const done = typeof plan === "string" ? undefined : plan.steps.filter((each) => each.state === "done").at(-1);
  const step = done === undefined ? null : { number: done.number, name: done.name };
  lastDoneSteps.set(folder, { stamp, step });
  return step;
}

/** Every house on the street with a project, and how it stands right now. */
export function housesOf(desk: ChatDesk): HouseCard[] {
  const job = clockJobNow(desk.chatsFolder);
  return desk.houses.flatMap((entry): HouseCard[] => {
    if (isForSale(entry)) return [];
    const folder = desk.street.find((house) => house.project === entry.project)?.folder;
    if (folder === undefined || !isFolder(folder)) return [{ project: entry.project, build: entry.build, light: "dark", answering: null, lastAgent: null, steps: null, working: null }];
    const chat = chatOfHouse(desk, entry.project);
    const round = job?.kind === "round" && job.project === entry.project;
    const light: HouseLight = chat.running ? (chat.approvals.length > 0 ? "needs-you" : "working") : round ? "working" : "idle";
    const parallel = chat.running && houseRunOf(desk.chatsFolder, entry.project)?.parallel === true;
    const doing = doingWordsOf(parallel, !chat.running && round, parallel ? currentStepsOf(entry.project, folder) : []);
    return [{ project: entry.project, build: entry.build, light, answering: chat.answering, lastAgent: chat.lastAgent, steps: planStepsOf(entry.project, folder), working: chat.working, doing }];
  });
}

/** The projects the for-sale lot offers, by name only: the phone never sees or sends a folder path. */
export function streetCandidatesOf(desk: ChatDesk): { project: string }[] {
  const { street, projectsFolders } = liveStreet(desk.environment);
  return foldersToMoveIn(street, projectsFolders).map(({ project }) => ({ project }));
}

/** Moves in the offered project of this name; a name the lot doesn't offer moves nothing. */
export function moveInByName(desk: ChatDesk, project: string): Moving {
  const { file, street, projectsFolders } = liveStreet(desk.environment);
  const offered = foldersToMoveIn(street, projectsFolders).find((candidate) => candidate.project === project);
  if (offered?.folder === undefined) return { moved: false, reason: `${project} isn't a project folder the street can take, so nothing moved.` };
  return moveIn(file, offered.folder, projectsFolders);
}

/** Approvals waiting on the owner right now, unanswered and not yet timed out. */
export function waitingApprovalsOf(desk: ChatDesk, now: number): WaitingApproval[] {
  return housesOf(desk)
    .filter((card) => card.light === "needs-you")
    .flatMap((card) =>
      approvalsOf(desk.chatsFolder, card.project)
        .filter((request) => request.answer === undefined)
        .map((request) => ({ project: card.project, id: request.id, askedAt: Date.parse(request.askedAt) }))
        .filter((approval) => Number.isFinite(approval.askedAt) && now - approval.askedAt < APPROVAL_TIMEOUT_MS),
    );
}

/** The projects that could take `project`'s lot, by name only. */
export function swapCandidatesOf(desk: ChatDesk, project: string): { project: string }[] {
  const { street, projectsFolders } = liveStreet(desk.environment);
  return foldersToSwapIn(street, project, projectsFolders).map((offered) => ({ project: offered.project }));
}

/** Puts the offered project named `incoming` on `project`'s lot; a name not offered moves nothing. */
export function swapByName(desk: ChatDesk, project: string, incoming: string): Moving {
  const { file, street, projectsFolders } = liveStreet(desk.environment);
  const offered = foldersToSwapIn(street, project, projectsFolders).find((candidate) => candidate.project === incoming);
  if (offered?.folder === undefined) return { moved: false, reason: `${incoming} can't take ${project}'s place, so nothing moved.` };
  return swapHouse(file, project, offered.folder, projectsFolders);
}

export function moveOutByName(desk: ChatDesk, project: string): Moving {
  const { file, projectsFolders } = liveStreet(desk.environment);
  return moveOut(file, project, projectsFolders);
}

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".glb": "model/gltf-binary",
};

/** The hash of index.html's one inline <style>: the dark shell that paints before any file loads (step 143). tests/hub/phone-shell.test.ts keeps it in step. */
export const SHELL_STYLE_HASH = "sha256-syR0RtEhSk0lS/VRWQWZ15BLsvsdeF0t624A2/tV78A=";
/** How long a project's panel waits for its posts before opening without them. */
const POSTS_WAIT_MS = 1500;
const SECURITY_HEADERS = {
  // blob: is for the 3D stage: GLTFLoader hands a model's textures over as blob: URLs, which Safari loads as images and Chrome fetches.
  "content-security-policy": `default-src 'self'; img-src 'self' data: blob:; style-src 'self' '${SHELL_STYLE_HASH}'; script-src 'self'; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export type PhoneFiles = { phone: string; widget: string; village: string };

export type PhoneServerOptions = {
  host: string;
  port: number;
  tokenFile: string;
  deskNow: () => ChatDesk;
  files: PhoneFiles;
  /** The HTTPS name `tailscale serve` gives the hub, lower case; null or missing when it isn't served. */
  servedName?: string | null;
  /** Where pushes go; by default the keys and subscriptions next to the token. */
  push?: PushKeeper;
  /** How often to look for approvals to push; the tests use milliseconds. */
  pushCheckEveryMs?: number;
  /** Asks, runs and screenshots (step 73c); the hub's own by default. */
  actions?: PhoneActionDoors;
  /** The dev server preview (step 74); only with the served name, and off when missing. */
  previews?: Previews;
  /** The Face ID lock (step 75), shared with the preview; only with the served name, and made from the token's folder when missing. */
  lock?: PhoneLock;
  /** The community hall (step 77): the hub's folder and ids by default, and Terminal for its full view. */
  hall?: HallOptions & { openTerminal?: FullViewOpener };
  /** How fix mode (step 179) reaches git, its runs and the switch to a fix; the hub's own by default. */
  fixes?: Partial<FixModeDoors>;
  /** Voice in the hall (step 78): the Kokoro/Whisper models on this Mac. */
  voice?: Voice;
  /** The money crew's private folder (step 79); HUB_MONEY_FOLDER or ~/Projects/money-crew when missing. */
  moneyFolder?: string;
  /** launchd for the crew clock's switch (step 156); the tests hand in a fake runner. */
  clock?: CrewClockDoors;
};

/** The page's files by their path: the phone page, the widget's shared chat helpers, and the built village package. */
/** A fingerprint of the page's own files: a Home Screen app that comes back to a different one reloads to pick it up. Contents, not times, so a rebuild that changes nothing doesn't count. */
export function pageVersionOf(files: PhoneFiles): string {
  const print = createHash("sha256");
  for (const root of [files.phone, files.widget, files.village]) {
    let names: string[];
    try {
      names = (readdirSync(root, { recursive: true }) as string[]).filter((name) => STATIC_TYPES[extname(name)] !== undefined).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        print.update(`${root}/${name}\0`).update(readFileSync(join(root, name)));
      } catch {
        // A file removed between listing and reading just doesn't count.
      }
    }
  }
  return print.digest("hex").slice(0, 16);
}

/** The stage (step 159): the only hub. "/" and every older page's address land here. */
export const STAGE_PAGE = "/phone/versions/stage/index.html";
/** The old hub and its prototypes. Only their pages move; the stage still loads some of their scripts and pictures. */
export const PAGES_MOVED_TO_STAGE: ReadonlySet<string> = new Set([
  "/",
  "/phone/index.html",
  "/phone/versions/index.html",
  "/phone/versions/home/index.html",
  "/phone/versions/party/index.html",
  "/phone/versions/wild/index.html",
  "/phone/versions/world/index.html",
]);

function staticFileOf(path: string, files: PhoneFiles): string | null {
  const roots: [string, string][] = [["/phone/", files.phone], ["/widget/", files.widget], ["/village/", files.village]];
  // Pairing and the Face ID lock, then on to the stage.
  if (path === "/pair") return join(files.phone, "door.html");
  // The service worker sits at the root so its scope covers the whole page.
  if (path === "/sw.js") return join(files.phone, "sw.js");
  if (path === "/manifest.webmanifest") return join(files.phone, "manifest.webmanifest");
  for (const [prefix, root] of roots) {
    if (!path.startsWith(prefix)) continue;
    const file = resolve(root, `.${decodeURIComponent(path.slice(prefix.length - 1))}`);
    if (!file.startsWith(resolve(root) + sep) || STATIC_TYPES[extname(file)] === undefined) return null;
    return file;
  }
  return null;
}

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}): void {
  response.writeHead(status, { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  response.end(JSON.stringify(body));
}

/** Thrown by readBody past BODY_BYTES_AT_MOST, so the server can answer 413 before it closes. */
const CHAT_MEDIA_PATH = "/api/chat-media/";
const MEDIA_GONE = { sent: false, reason: MEDIA_WORDS.gone };

class BodyTooBig extends Error {}

/** Whether every %-escape in `path` decodes: a broken one makes decodeURIComponent throw. */
function isDecodable(path: string): boolean {
  try {
    decodeURIComponent(path);
    return true;
  } catch {
    return false;
  }
}

/** A body as bytes (the phone's recorded speech), with its own cap. */
function readBytes(request: IncomingMessage, atMost: number): Promise<Buffer> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on("data", (part: Buffer) => {
      if (size > atMost) return;
      size += part.length;
      if (size > atMost) fail(new BodyTooBig());
      else parts.push(part);
    });
    request.on("end", () => done(Buffer.concat(parts)));
    request.on("error", () => done(Buffer.alloc(0)));
  });
}

function readBody(request: IncomingMessage, atMost = BODY_BYTES_AT_MOST): Promise<Record<string, unknown> | null> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on("data", (part: Buffer) => {
      if (size > atMost) return;
      size += part.length;
      if (size > atMost) fail(new BodyTooBig());
      else parts.push(part);
    });
    request.on("end", () => {
      try {
        const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
        done(typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null);
      } catch {
        done(null);
      }
    });
    request.on("error", () => done(null));
  });
}

const LEARNING_FILE_PREFIX = "/api/learning/file/";
/** A crew member's creation, opened from the whiteboard: /api/whiteboard/made/<agent>/<path under creations/>. */
const MADE_FILE_PREFIX = "/api/whiteboard/made/";

const NOT_UNDERSTOOD = { sent: false, reason: "The phone sent something the hub didn't understand." };

export function createPhoneServer({ host, port, tokenFile, deskNow, files, servedName = null, push, pushCheckEveryMs = PUSH_CHECK_EVERY_MS, actions, previews, lock, hall = {}, voice = voiceOf(hall), moneyFolder = moneyFolderFrom(), clock, fixes }: PhoneServerOptions): Server {
  const workshopFolder = hall.hubFolder ?? process.cwd();
  const fixMode = phoneFixesOf(deskNow, workshopFolder, fixes);
  const clockDoors: CrewClockDoors = clock ?? { folder: launchAgentsFolderOf(), uid: process.getuid?.() ?? null, run: commandRun };
  const allowedHosts = allowedHostsOf(host, port);
  const phoneLock = servedName === null ? null : (lock ?? phoneLockOf({ servedName, tokenFile }));
  // Apple's push service turns down a subject it can't read as a real https URL or mailto.
  const pushes = push ?? pushKeeperOf({ folder: dirname(tokenFile), writePrivately, subject: servedName === null ? "mailto:agent-hub@localhost.invalid" : `https://${servedName}` });
  const nudger = approvalNudger((payload) => void pushes.sendToAll(payload));
  const shown: ShownRequests = new Map();
  const pairCodes = pairCodeKeeper(pairCodeFileOf(tokenFile));
  const actionDoors = actions ?? hubActionDoors();
  const phoneActionCalls = phoneActions(actionDoors);
  const commandsOf = (project: string) => projectsWithCommands(deskNow().houses, [], { ...process.env, ...deskNow().environment }).find((each) => each.project === project)?.commands ?? null;
  const changes = postChanges({ deskNow, commandsOf });
  const posts = phonePosts({ headers: SECURITY_HEADERS, changes });
  const answers = postAnswers({
    folder: hubDataFolderOf(deskNow().chatsFolder),
    postsNow: (fresh) => posts.postsNow(deskNow(), { fresh }),
    commandsOf,
  });
  let postsLookedAt = 0;

  /** The posts waiting on Keani, for the project's panel. A slow project never holds the panel up: they show on its next look. */
  async function waitingPostsOf(desk: ChatDesk, project: string): Promise<{ id: string; goesOut: string }[]> {
    const looked = posts.postsNow(desk).then(({ posts: all }) => all.filter((post) => post.project === project && post.state === "waiting" && Date.parse(post.goesOut) > Date.now()));
    return Promise.race([looked, new Promise<[]>((done) => setTimeout(() => done([]), POSTS_WAIT_MS).unref())]);
  }

  async function lookForNewPosts(): Promise<void> {
    // Keani is waiting on a rework they asked for, so the end of one is looked at right away.
    if (Date.now() - postsLookedAt < POST_NEWS_EVERY_MS && changes.lastEndedMs() < postsLookedAt) return;
    postsLookedAt = Date.now();
    const desk = deskNow();
    const { posts: all } = await posts.postsNow(desk);
    tellNewPosts({ folder: hubDataFolderOf(desk.chatsFolder), push: (payload) => void pushes.sendToAll(payload), writePrivately, stuckRunOf: changes.stuckRunOf }, all);
  }

  /** Starts Mars on a post Keani sent back, as the project has it now. Only ever from Keani's tap. */
  async function startPostChange(body: Record<string, unknown> | null, again: boolean): Promise<[status: number, reply: { outcome: "started" | "not_started"; words: string }]> {
    const written = typeof body?.note === "string" ? body.note.trim() : "";
    if (written.length > NOTE_MAX_LENGTH) return [400, { outcome: "not_started", words: `That note is too long. Keep it under ${NOTE_MAX_LENGTH} characters.` }];
    const { posts: all, unreachable } = await posts.postsNow(deskNow(), { fresh: true });
    const post = all.find((each) => each.project === body?.project && each.id === body.id);
    if (post === undefined || unreachable.includes(post.project)) return [503, { outcome: "not_started", words: "Couldn't get through to the post, so Mars wasn't started. Try again." }];
    if (post.state !== "changing" || post.version !== body?.version) return [409, { outcome: "not_started", words: "This post changed since you opened it. Have a look again." }];
    const note = written || changes.changeOf(post)?.note || post.note || "";
    if (note === "") return [400, { outcome: "not_started", words: "Say what to change first." }];
    changes.start(post, { note, again });
    return [200, { outcome: "started", words: "" }];
  }

  function serveFile(path: string, response: ServerResponse): void {
    const file = staticFileOf(path, files);
    let body: Buffer;
    try {
      if (file === null) throw new Error("not a page file");
      body = readFileSync(file);
    } catch {
      send(response, 404, { reason: "Nothing here." });
      return;
    }
    response.writeHead(200, { ...SECURITY_HEADERS, "content-type": STATIC_TYPES[extname(file as string)], "cache-control": "no-cache" });
    response.end(body);
  }

  /** A crew member's file from the school folder: shown in place when the phone can show it safely, else downloaded. */
  function serveLearningFile(request: IncomingMessage, path: string, response: ServerResponse, prefix: string = LEARNING_FILE_PREFIX, fileOf: typeof learningFileOf = learningFileOf): void {
    let agent = "";
    let pieces: string[] = [];
    try {
      [agent = "", ...pieces] = path.slice(prefix.length).split("/").map((piece) => decodeURIComponent(piece));
    } catch {
      return send(response, 404, { reason: "Nothing here." });
    }
    const found = fileOf(schoolFolderOf(deskNow().chatsFolder), agent, pieces);
    if (found === null) return send(response, 404, { reason: "Nothing here." });
    if (statSync(found.file).size > FILE_BYTES_SERVED_AT_MOST) return send(response, 413, { reason: "That file is too big for the phone." });
    const download = new URL(request.url ?? "/", "http://phone.invalid").searchParams.has("download") || !found.known;
    const name = basename(found.file).replace(/[^\w.-]/g, "_");
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      // A crew-made page or drawing opens in a sandbox: no scripts, no reach into the hub.
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      "content-type": found.type,
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "cache-control": "no-store",
    });
    response.end(readFileSync(found.file));
  }

  /** A piece of the crew's art waiting for review: GET /api/art/<project>/<id>/picture. */
  function serveArtPicture(path: string, response: ServerResponse): void {
    const named = artPathOf(path);
    const found = named?.picture === true ? artPictureOf(deskNow(), named.project, named.id) : null;
    if (found === null) return send(response, 404, { reason: "Nothing here." });
    response.writeHead(200, { ...SECURITY_HEADERS, "content-security-policy": "sandbox; default-src 'none'", "content-type": found.type, "cache-control": "no-store" });
    response.end(readFileSync(found.file));
  }

  /** The three lines over the project's chat (step 178); null when its plan is there but can't be read. */
  async function planLinesOf(desk: ChatDesk, project: string, folder: string, house: HouseCard | null): Promise<ProjectLines | null> {
    const { plan } = projectPlanOf(project, folder);
    if (plan === "unreadable") return null;
    if (plan === "missing") return { none: true };
    // A frozen project's history stays unread: its plan is all the hub looks at.
    const finished = frozenProjects(desk.environment).has(project) ? null : await finishedStepOf({ folder, path: plan.path, steps: plan.steps });
    return projectLinesOf({ steps: plan.steps, answering: house?.answering?.display ?? null, doing: house?.doing ?? null, finished });
  }

  /** GET /api/ring/<project>: one ring project up close, in one call so the stage's panel opens at once. */
  async function ringDetailRead(named: string): Promise<[number, unknown]> {
    let project = "";
    try {
      project = decodeURIComponent(named);
    } catch {
      return [404, NOT_UNDERSTOOD];
    }
    const desk = deskNow();
    if (!readRing(hubDataFolderOf(desk.chatsFolder)).includes(project)) return [404, { reason: `${project} isn't on the stage.` }];
    const folder = desk.street.find((house) => house.project === project)?.folder;
    const onStreet = folder !== undefined && isFolder(folder);
    const chat = onStreet ? chatOfHouse(desk, project) : null;
    const lastCrewTurn = chat?.turns.findLast((turn) => turn.who === "agent" && turn.text.trim() !== "");
    const house = housesOf(desk).find((card) => card.project === project) ?? null;
    const money = project === basename(moneyFolder) && existsSync(moneyFolder) ? phoneMoneyOf(moneyFolder) : null;
    // `talk`: whether its house chat exists, so the stage's room (step 169) only reads a chat that's there.
    return [
      200,
      {
        talk: onStreet,
        ...ringDetailOf({
          project,
          house,
          lastCrewWords: lastCrewTurn?.who === "agent" ? lastCrewTurn : null,
          plan: onStreet ? await planLinesOf(desk, project, folder, house) : null,
          asks: actionDoors.asksNow(desk).filter((ask) => ask.project === project),
          approvals: chat?.approvals ?? [],
          posts: await waitingPostsOf(desk, project),
          money,
        }),
      },
    ];
  }

  // Starts at the newest pulse already there, so a hub restart doesn't send an old one again.
  let pulsePushedAt = readPulses(pulsesFileOf(deskNow().chatsFolder))[0]?.at ?? "";
  // Only reports fixed after the hub started buzz the phone.
  let reportsPushedAt = new Date().toISOString();
  let fixesPushedAt = reportsPushedAt;
  // The runs already over when the hub started are noted on the first look, not buzzed.
  const endedRuns = new Map<string, string>();
  let lookedOnce = false;
  function checkForPushes(): void {
    if (pushes.subscriptions().length === 0) return;
    lookForNewPosts().catch((problem: unknown) => console.error(problem instanceof Error ? problem.message : String(problem)));
    const now = Date.now();
    const desk = deskNow();
    nudger.check(waitingApprovalsOf(desk, now), now);
    const signedOut = signedOutNow(hubDataFolderOf(desk.chatsFolder));
    if (signedOut !== null && shouldTellSignedOut(hubDataFolderOf(desk.chatsFolder), signedOut)) void pushes.sendToAll(SIGNED_OUT_PUSH);
    for (const house of desk.street) {
      const run = houseRunOf(desk.chatsFolder, house.project);
      if (run?.ended == null || endedRuns.get(house.project) === run.runId) continue;
      const firstLook = !endedRuns.has(house.project) && !lookedOnce;
      endedRuns.set(house.project, run.runId);
      // While signed out every run fails for that one reason, already told above.
      const failedSignedOut = signedOut !== null && run.ended.stopped === undefined && run.ended.exitCode !== 0;
      if (!firstLook && !failedSignedOut) void pushes.sendToAll(donePushOf(house.project, run, lastReplyShortOf(desk.chatsFolder, house.project)));
    }
    lookedOnce = true;
    const newest = readPulses(pulsesFileOf(desk.chatsFolder))[0];
    if (newest !== undefined && newest.at > pulsePushedAt) {
      pulsePushedAt = newest.at;
      void pushes.sendToAll(pulsePushOf(newest));
    }
    const fixed = reportsOf(hubDataFolderOf(desk.chatsFolder)).filter((report) => report.status === "fixed" && report.commit !== undefined && (report.markedAt ?? "") > reportsPushedAt);
    for (const report of fixed) void pushes.sendToAll(fixedPushOf(report));
    reportsPushedAt = fixed.reduce((latest, report) => ((report.markedAt ?? "") > latest ? (report.markedAt as string) : latest), reportsPushedAt);
    for (const fix of fixesWaitingSince(hubDataFolderOf(desk.chatsFolder), fixesPushedAt)) {
      void pushes.sendToAll(fixWaitingPushOf(fix));
      fixesPushedAt = fix.updatedAt;
    }
  }

  async function pushCall(method: string, what: string, request: IncomingMessage): Promise<[number, unknown]> {
    if (method === "GET" && what === "key") return [200, { key: pushes.publicKey() }];
    if (method !== "POST" || (what !== "subscribe" && what !== "unsubscribe")) return [404, NOT_UNDERSTOOD];
    const body = await readBody(request);
    if (what === "unsubscribe") {
      if (typeof body?.endpoint !== "string") return [400, NOT_UNDERSTOOD];
      pushes.unsubscribe(body.endpoint);
      return [200, { subscribed: false }];
    }
    const subscription = subscriptionFrom(body?.subscription);
    if (subscription === null) return [400, { subscribed: false, reason: "That isn't an alerts subscription the hub can use." }];
    pushes.subscribe(subscription);
    return [200, { subscribed: true }];
  }

  async function pair(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readBody(request);
    const token = readToken(tokenFile);
    if (typeof body?.code === "string") {
      if (token === null || !pairCodes.trade(body.code)) {
        send(response, 403, { paired: false, reason: "That code is wrong, used or old. Run hub:phone -- pair on the Mac for a new one." });
        return;
      }
    } else if (token === null || typeof body?.token !== "string" || !sameSecret(body.token, token)) {
      send(response, 403, { paired: false, reason: "That pair link is old or wrong. Run hub:phone -- pair for a fresh one." });
      return;
    }
    // Secure only through the served name: the tailnet-IP and loopback hubs are plain http.
    const onServedName = servedName !== null && request.headers.host?.toLowerCase() === servedName;
    const cookie = `${COOKIE_NAME}=${cookieValueOf(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_DAYS * 24 * 60 * 60}${onServedName ? "; Secure" : ""}`;
    if (!onServedName || phoneLock === null) {
      send(response, 200, { paired: true }, { "set-cookie": cookie });
      return;
    }
    send(response, 200, { paired: true, lock: { on: phoneLock.isOn(), canSetUp: true } }, { "set-cookie": [cookie, phoneLock.setupCookieAfterPair()] });
  }

  async function houseCall(method: string, project: string, what: string | undefined, extra: string | undefined, request: IncomingMessage): Promise<[number, unknown]> {
    // The workshop's chat is agent-hub's, open even while agent-hub has no house on the street.
    const desk = withWorkshopHouse(deskNow(), workshopFolder);
    if (!desk.street.some((house) => house.project === project)) return [404, { reason: `${project} has no house on the street.` }];
    if (method === "GET" && what === undefined) {
      const read = await readOfAsync(desk, project);
      rememberShown(shown, project, read.approvals);
      const folder = desk.street.find((house) => house.project === project)?.folder ?? "";
      const asked = new Map(read.approvals.length === 0 ? [] : approvalsOf(desk.chatsFolder, project).map((request) => [request.id, request]));
      const approvals = read.approvals.map((request) => {
        const raw = asked.get(request.id);
        return phoneApprovalOf(request, raw === undefined ? UNKNOWN_LOOK : riskLookOf(raw.tool, raw.input, folder));
      });
      const plan = read.plan === null ? null : { ...read.plan, lastDone: lastDoneStepOf(project, folder) };
      return [200, { ...read, plan, approvals, othersNeedYou: othersNeedingYou(housesOf(desk), project) }];
    }
    if (method === "GET" && what === "approvals" && extra !== undefined) {
      if (shown.get(project)?.get(extra) === undefined) return [404, { reason: "That request isn't the one on your screen." }];
      const request = chatOfHouse(desk, project).approvals.find((each) => each.id === extra);
      if (request === undefined) return [404, { reason: "That request isn't waiting any more." }];
      const entry = shown.get(project)?.get(extra);
      if (entry !== undefined) entry.opened = true;
      return [200, { id: request.id, fullWords: "fullWords" in request ? request.fullWords : request.words }];
    }
    if (method === "GET" && what === "card" && extra === undefined) {
      const folder = desk.street.find((house) => house.project === project)?.folder;
      if (folder === undefined || !isFolder(folder)) return [404, { reason: `${project}'s folder isn't there.` }];
      return [200, await projectCardOf(project, folder, { claudeHome: desk.claudeHome })];
    }
    if (method === "GET" && what === "run" && extra === undefined) {
      return [200, runShowOf(desk.chatsFolder, project, desk.street.find((house) => house.project === project)?.folder ?? "")];
    }
    if (method !== "POST" || extra !== undefined) return [404, NOT_UNDERSTOOD];
    const body = await readBody(request);
    if (body === null) return [400, NOT_UNDERSTOOD];
    if (what === "send") {
      if (typeof body.message !== "string") return [400, NOT_UNDERSTOOD];
      await readAheadForSearch(hubDataFolderOf(desk.chatsFolder), body.message);
      const media = mediaWith(body);
      if (media === null) return [200, MEDIA_GONE];
      return [200, sendToHouse(deskNow(), project, body.message, { media })];
    }
    if (what === "stop") return [200, stopHouseChat(desk, project)];
    if (what === "unpin") return [200, unpinLink(desk.chatsFolder, project)];
    if (what === "picture") return typeof body.file === "string" ? [200, screenshotOf(desk.chatsFolder, project, body.file)] : [400, NOT_UNDERSTOOD];
    if (what === "preview") {
      if (previews === undefined) return [404, { chosen: false, reason: "The preview needs the hub on its served name." }];
      const folder = desk.street.find((house) => house.project === project)?.folder ?? "";
      return previews.choose(cookieOf(request.headers.cookie) ?? "", project, folder);
    }
    if (what === "parallel") return body.confirm === true ? [200, runParallel(desk, project)] : [400, { sent: false, reason: "Parallel needs a yes first." }];
    if (what === "answer") {
      const { id, choice } = body;
      if (typeof id !== "string" || typeof choice !== "string") return [400, NOT_UNDERSTOOD];
      const refused = answerRefusal(shown, project, id, choice);
      if (refused !== null) return [409, { answered: false, reason: refused }];
      const outcome = answerHouseApproval(desk, project, id, choice);
      if (outcome.answered) shown.get(project)?.delete(id);
      return [200, outcome];
    }
    if (what === "answer-all") {
      if (!Array.isArray(body.ids) || !body.ids.every((id: unknown) => typeof id === "string")) return [400, NOT_UNDERSTOOD];
      return [200, allowEverydayAsks(desk, shown, project, body.ids as string[])];
    }
    return [404, NOT_UNDERSTOOD];
  }

  function switched(outcome: HallSwitchOutcome): [number, unknown] {
    return outcome.switched ? [200, outcome.now] : [409, { reason: outcome.reason }];
  }

  /** What the owner added to this message: undefined when nothing, null when it's no longer here. */
  function mediaWith(body: Record<string, unknown>): MediaToSend | null | undefined {
    if (body.attached === undefined) return undefined;
    return typeof body.attached === "string" ? mediaToSend(hubDataFolderOf(deskNow().chatsFolder), body.attached) : null;
  }

  async function hallCall(method: string, what: string | undefined, request: IncomingMessage): Promise<[number, unknown]> {
    const desk = deskNow();
    if (method === "GET" && what === undefined) return [200, hallNowOf(desk, hall)];
    if (method === "GET" && what === "notes") return [200, { notes: hallNotesOf(desk.chatsFolder) }];
    if (method === "GET" && what === "desk") return [200, deskNowOf(desk, hall)];
    if (method === "GET" && what === "private") return [200, { chats: privateChatsOf(desk, hall) }];
    if (method !== "POST" || what === undefined) return [404, NOT_UNDERSTOOD];
    const body = await readBody(request, what === "attach" ? HALL_ATTACH_BODY_BYTES_AT_MOST : BODY_BYTES_AT_MOST);
    if (body === null) return [400, NOT_UNDERSTOOD];
    const media = mediaWith(body);
    if (media === null) return [200, MEDIA_GONE];
    if (what === "send") {
      if (typeof body.text !== "string") return [400, NOT_UNDERSTOOD];
      await readAheadForSearch(hubDataFolderOf(desk.chatsFolder), body.text);
      return [200, sendToHall(deskNow(), body.text, { ...hall, media })];
    }
    if (what === "attach") {
      // A page from before several pictures could go sends one `image`.
      const images: unknown = body.images ?? (body.image === undefined ? undefined : [body.image]);
      if (typeof body.text !== "string" || !Array.isArray(images) || images.length === 0 || !images.every((each) => typeof each === "string")) return [400, NOT_UNDERSTOOD];
      if (images.reduce((total: number, each: string) => total + Buffer.byteLength(each, "base64"), 0) > PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE) return [413, { sent: false, reason: PICTURES_TOO_BIG_TOGETHER_WORDS }];
      const paths: string[] = [];
      for (const image of images) {
        const added = addHallPicture(desk, image);
        if ("reason" in added) return [400, { sent: false, reason: added.reason }];
        paths.push(added.path);
      }
      await readAheadForSearch(hubDataFolderOf(desk.chatsFolder), body.text);
      return [200, sendToHall(deskNow(), body.text, { ...hall, pictures: paths })];
    }
    if (what === "picture") return typeof body.file === "string" ? [200, hallPictureOf(desk, body.file)] : [400, NOT_UNDERSTOOD];
    if (what === "stop") return [200, stopHall(desk)];
    if (what === "desk-send") return typeof body.text === "string" ? [200, sendToDesk(desk, body.text, { ...hall, media })] : [400, NOT_UNDERSTOOD];
    if (what === "private-send") {
      if (typeof body.agent !== "string" || typeof body.text !== "string") return [400, NOT_UNDERSTOOD];
      await readAheadForSearch(hubDataFolderOf(desk.chatsFolder), body.text);
      return [200, sendPrivately(deskNow(), body.agent, body.text, { ...hall, media })];
    }
    if (what === "desk-stop") return [200, stopDesk(desk)];
    if (what === "new") return switched(newHallTopic(desk, hall));
    if (what === "open") return typeof body.id === "string" ? switched(openHallTopic(desk, body.id, hall)) : [400, NOT_UNDERSTOOD];
    if (what === "keep") return [200, keepHallTopic(desk, hall)];
    if (what === "handoff") return typeof body.id === "string" && typeof body.choice === "string" ? [200, answerHallHandoff(desk, body.id, body.choice)] : [400, NOT_UNDERSTOOD];
    if (what === "idea") return typeof body.text === "string" ? [200, addHallIdea(desk, body.text)] : [400, NOT_UNDERSTOOD];
    if (what === "react") return typeof body.agent === "string" && typeof body.line === "string" && typeof body.reaction === "string" && (body.words === undefined || typeof body.words === "string") ? [200, reactToHallLine(desk, body.agent, body.line, body.reaction, body.words, body.private === true)] : [400, NOT_UNDERSTOOD];
    if (what === "full-view") return [200, openHallFullView(desk, hall.openTerminal ?? terminalOpener, hall)];
    return [404, NOT_UNDERSTOOD];
  }

  const HEAR_ROUNDS: HearRound[] = ["talk", "call", "watch", "enroll"];
  const VOICE_NOT_READY = { reason: "Voice isn't set up on the Mac yet." };

  /** /api/hall/voice/<what>[/<round>]: answers JSON, except say, which answers a WAV. */
  async function voiceCall(method: string, what: string | undefined, round: string | undefined, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const desk = deskNow();
    try {
      if (method === "GET" && what === undefined) return send(response, 200, voice.status(desk));
      if (method !== "POST" || what === undefined) return send(response, 404, NOT_UNDERSTOOD);
      if (what === "hear") {
        if (!HEAR_ROUNDS.includes(round as HearRound)) return send(response, 404, NOT_UNDERSTOOD);
        const pcm = await readBytes(request, HEAR_BYTES_AT_MOST);
        return send(response, 200, await voice.hear(desk, round as HearRound, pcm));
      }
      if (round !== undefined) return send(response, 404, NOT_UNDERSTOOD);
      const body = await readBody(request);
      if (body === null) return send(response, 400, NOT_UNDERSTOOD);
      if (what === "pick") {
        const picked = typeof body.agent === "string" && typeof body.voice === "string" ? voice.pick(desk, body.agent, body.voice) : null;
        return picked === null ? send(response, 400, NOT_UNDERSTOOD) : send(response, 200, picked);
      }
      if (what === "say") {
        if (typeof body.agent !== "string" || typeof body.text !== "string") return send(response, 400, NOT_UNDERSTOOD);
        const wav = await voice.say(body.agent, body.text);
        response.writeHead(200, { ...SECURITY_HEADERS, "content-type": "audio/wav", "cache-control": "no-store", "content-length": String(wav.length) });
        response.end(wav);
        return;
      }
      if (what === "forget") return send(response, 200, voice.forget());
      return send(response, 404, NOT_UNDERSTOOD);
    } catch (problem) {
      if (problem instanceof VoiceNotReady) return send(response, 503, VOICE_NOT_READY);
      throw problem;
    }
  }

  async function streetCall(method: string, what: string | undefined, request: IncomingMessage): Promise<[number, unknown]> {
    const desk = deskNow();
    if (method === "GET" && what === "candidates") return [200, { candidates: streetCandidatesOf(desk) }];
    if (method !== "POST" || (what !== "move-in" && what !== "move-out" && what !== "swaps" && what !== "swap")) return [404, NOT_UNDERSTOOD];
    const body = await readBody(request);
    if (typeof body?.project !== "string" || body.project === "") return [400, NOT_UNDERSTOOD];
    if (what === "swaps") return [200, { candidates: swapCandidatesOf(desk, body.project) }];
    if (what === "swap") {
      if (typeof body.for !== "string" || body.for === "") return [400, NOT_UNDERSTOOD];
      const swapping = swapByName(desk, body.project, body.for);
      return [swapping.moved ? 200 : 409, swapping.moved ? { moved: true } : swapping];
    }
    const moving = what === "move-in" ? moveInByName(desk, body.project) : moveOutByName(desk, body.project);
    return [moving.moved ? 200 : 409, moving.moved ? { moved: true } : moving];
  }

  /** Step 193: a video or picture for a crew chat comes in here, and its small picture goes back out. */
  async function chatMedia(method: string, what: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const dataFolder = hubDataFolderOf(deskNow().chatsFolder);
    if (method === "POST" && what === "add") {
      const outcome = await takeInMedia(dataFolder, request);
      return send(response, "attached" in outcome ? 200 : 422, outcome);
    }
    const thumb = method === "GET" && what.endsWith(".jpg") ? mediaThumbOf(dataFolder, what.slice(0, -".jpg".length)) : null;
    if (thumb === null) return send(response, 404, { reason: "Nothing here." });
    response.writeHead(200, { ...SECURITY_HEADERS, "content-type": "image/jpeg", "cache-control": "private, max-age=86400" });
    response.end(thumb);
  }

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? "GET";
    const refused = headerRefusal(method, request.headers.host, request.headers.origin, allowedHosts, servedName);
    if (refused !== null) {
      send(response, 403, { reason: refused });
      return;
    }
    const path = new URL(request.url ?? "/", "http://phone.invalid").pathname;
    if (!isDecodable(path)) {
      send(response, 400, { reason: "bad address" });
      return;
    }
    if (!path.startsWith("/api/")) {
      if (method !== "GET" && method !== "HEAD") send(response, 405, { reason: "Pages are only read." });
      else if (path === "/page-version") send(response, 200, { version: pageVersionOf(files) });
      else if (PAGES_MOVED_TO_STAGE.has(path)) {
        response.writeHead(302, { ...SECURITY_HEADERS, location: `${STAGE_PAGE}${new URL(request.url ?? "/", "http://phone.invalid").search}`, "cache-control": "no-store" });
        response.end();
      } else serveFile(path, response);
      return;
    }
    if (path === "/api/pair" && method === "POST") return pair(request, response);
    if (!hasPairedCookie(request.headers.cookie, readToken(tokenFile))) {
      send(response, 401, { reason: "This phone isn't paired yet. Open the pair link your Mac shows." });
      return;
    }
    const onServedName = servedName !== null && request.headers.host?.toLowerCase() === servedName;
    if (path.startsWith("/api/lock/")) {
      if (!onServedName || phoneLock === null) return send(response, 404, { reason: "The Face ID lock needs the hub on its served name." });
      const [status, body, headers] = await phoneLock.call(method, path.slice("/api/lock/".length), request.headers.cookie, () => readBody(request));
      return send(response, status, body, headers);
    }
    // The page says when it polls from the background, so a hidden app doesn't keep itself unlocked.
    const inView = request.headers["x-hub-hidden"] !== "yes";
    const pushKey = method === "GET" && path === "/api/push/key";
    if (onServedName && phoneLock !== null && !pushKey && phoneLock.isOn() && !phoneLock.isUnlocked(request.headers.cookie, inView ? "app" : "background")) {
      return send(response, 401, { locked: true, reason: "The hub is locked. Unlock it with Face ID." });
    }
    if (path.startsWith("/api/push/")) {
      const [status, body] = await pushCall(method, path.slice("/api/push/".length), request);
      send(response, status, body);
      return;
    }
    if (method === "GET" && path === "/api/pulse") {
      const desk = deskNow();
      return send(response, ...phonePulseReadOf(desk.chatsFolder, waitingApprovalsOf(desk, Date.now()).length));
    }
    const read = phoneReadOf(method, path, deskNow);
    if (read !== null) return send(response, read[0], read[1]);
    if (method === "GET" && path.startsWith(LEARNING_FILE_PREFIX)) return serveLearningFile(request, path, response);
    if (method === "GET" && path.startsWith("/api/art/")) return serveArtPicture(path, response);
    const artAnswer = await phoneArtAnswerOf(method, path, () => readBody(request), deskNow);
    if (artAnswer !== null) return send(response, ...artAnswer);
    if (method === "GET" && path.startsWith(MADE_FILE_PREFIX)) return serveLearningFile(request, path, response, MADE_FILE_PREFIX, madeFileOf);
    const learning = await phoneLearningCallOf(method, path, () => readBody(request), deskNow().chatsFolder, files.phone);
    if (learning !== null) return send(response, ...learning);
    if (path.startsWith(CHAT_MEDIA_PATH)) return chatMedia(method, path.slice(CHAT_MEDIA_PATH.length), request, response);
    if (method === "GET" && path === "/api/whiteboard") {
      const { chatsFolder } = deskNow();
      const seenAt = seenAtIn(join(hubDataFolderOf(chatsFolder), WHITEBOARD_SEEN_FILE));
      return send(response, 200, whiteboardOf(schoolFolderOf(chatsFolder), Date.now(), join(hubDataFolderOf(chatsFolder), "crew-clock.log"), seenAt));
    }
    if (method === "GET" && path === "/api/ring") {
      const desk = deskNow();
      const dataFolder = hubDataFolderOf(desk.chatsFolder);
      const houses = new Map(housesOf(desk).map((card) => [card.project, card]));
      const running = clockRunNow(desk.chatsFolder);
      const endings = goodEndingsIn(dataFolder, new Date());
      const ring = ringProjectsOf(dataFolder).map((entry) => {
        const light = houses.get(entry.project)?.light;
        const run = light === "working" || light === "needs-you" ? houseRunOf(desk.chatsFolder, entry.project) : null;
        const money = entry.project === basename(moneyFolder);
        const activity = ringActivityOf({
          project: entry.project,
          running,
          parallelSince: run !== null && run.parallel && run.ended === null ? run.startedAt : null,
          finishedAt: [...(endings.get(entry.project) ?? []), ...(money ? goodMoneyEndingsIn(moneyFolder) : [])],
          ownScript: money ? MONEY_SCRIPT : null,
        });
        return { ...entry, waiting: light === "needs-you", activity };
      });
      return send(response, 200, { ring, candidates: ringCandidatesOf(dataFolder, liveStreet(desk.environment).projectsFolders), signedOut: signedOutNow(dataFolder) === null ? null : SIGNED_OUT_NOTICE });
    }
    if (method === "GET" && /^\/api\/ring\/[^/]+$/.test(path)) return send(response, ...(await ringDetailRead(path.slice("/api/ring/".length))));
    if (method === "POST" && (path === "/api/ring/add" || path === "/api/ring/remove")) {
      const body = await readBody(request);
      if (typeof body?.project !== "string") return send(response, 400, NOT_UNDERSTOOD);
      const desk = deskNow();
      const dataFolder = hubDataFolderOf(desk.chatsFolder);
      const change = path.endsWith("/add") ? addToRing(dataFolder, body.project, liveStreet(desk.environment).projectsFolders) : removeFromRing(dataFolder, body.project);
      if (change.changed && path.endsWith("/add")) {
        queueObjectBuild(dataFolder, body.project);
        // Only the hub behind the https name builds, so a test or second hub never spends Meshy credits.
        if (servedName !== null) startObjectBuilds(dataFolder);
      }
      return send(response, change.changed ? 200 : 409, change);
    }
    if (method === "GET" && path.startsWith("/api/objects/")) {
      const project = path.slice("/api/objects/".length).replace(/\.glb$/, "");
      const file = objectFileOf(hubDataFolderOf(deskNow().chatsFolder), project);
      if (!path.endsWith(".glb") || !isObjectName(project) || !existsSync(file)) return send(response, 404, { reason: "Nothing here." });
      response.writeHead(200, { ...SECURITY_HEADERS, "content-type": STATIC_TYPES[".glb"], "cache-control": "no-cache" });
      return void response.end(readFileSync(file));
    }
    // Agent bodies for the stage's crew ring (step 152); a frame is only ever one of the ten crew names.
    if (method === "GET" && path === "/api/crew-bodies") {
      const dataFolder = hubDataFolderOf(deskNow().chatsFolder);
      const crew = crewBodiesOf(dataFolder).map(({ agent, body, frame }) => ({ agent, name: hallNameOf(agent), body, frame }));
      const hall = existsSync(objectFileOf(dataFolder, "hall")) ? "/api/objects/hall.glb" : null;
      const classroom = existsSync(objectFileOf(dataFolder, "classroom")) ? "/api/objects/classroom.glb" : null;
      return send(response, 200, { crew, hall, classroom });
    }
    if (method === "GET" && path.startsWith("/api/crew-bodies/")) {
      const agent = path.slice("/api/crew-bodies/".length).replace(/\.png$/, "");
      if (!path.endsWith(".png") || !isCrewAgent(agent) || !existsSync(frameFileOf(agent))) return send(response, 404, { reason: "Nothing here." });
      response.writeHead(200, { ...SECURITY_HEADERS, "content-type": STATIC_TYPES[".png"], "cache-control": "no-cache" });
      return void response.end(readFileSync(frameFileOf(agent)));
    }
    // Posts (step 186): seen here, answered through the project's own door.
    if (method === "GET" && path === "/api/posts/fresh") {
      await posts.postsNow(deskNow(), { fresh: true });
      return void (await posts.call("GET", "/api/posts", request, response, deskNow));
    }
    if (await posts.call(method, path, request, response, deskNow)) return;
    if (method === "POST" && path === "/api/posts/answer") {
      const body = await readBody(request);
      const [status, reply] = await answers.answer(body);
      // The next look has to show what this answer changed, not the posts from before it.
      const mayHaveLanded = reply.outcome === "accepted" || reply.outcome === "no_answer";
      if (mayHaveLanded && body?.choice === "change") await startPostChange(body, false);
      else if (mayHaveLanded) await posts.postsNow(deskNow(), { fresh: true });
      return send(response, status, reply);
    }
    // Try again, Start Mars, or the note said differently (step 187).
    if (method === "POST" && path === "/api/posts/start") return send(response, ...(await startPostChange(await readBody(request), true)));
    // Resumes (step 182): only on this Mac, and a run starts only on Keani's tap.
    const aboutResume = /^\/api\/resumes(?:\/([a-f0-9]{16})(?:\/([a-z.]+))?)?$/.exec(path);
    if (aboutResume !== null) {
      const [, person, what] = aboutResume;
      const desk = deskNow();
      if (method === "GET") {
        if (person === undefined) return send(response, ...resumePeople(desk));
        if (what === undefined) return send(response, ...readPerson(desk, person));
        const kind = what === "resume.pdf" ? "pdf" : what === "page.png" ? "png" : null;
        if (kind === null) return send(response, 404, { reason: "Nothing there." });
        const page = await resumeFileOf(desk.chatsFolder, person, new URL(request.url ?? "/", "http://phone.invalid").searchParams.get("say") === "polished" ? "polished" : "plain", kind);
        if (page === null) return send(response, 404, { reason: "There's no finished resume yet." });
        response.writeHead(200, { ...SECURITY_HEADERS, "content-type": kind === "pdf" ? "application/pdf" : "image/png", "cache-control": "no-store", "content-length": page.length });
        return void response.end(page);
      }
      if (method === "POST" && person !== undefined && what === "file") {
        const bytes = await readBytes(request, RESUME_FILE_BYTES_AT_MOST);
        if (personOf(desk.chatsFolder, person) === null) return send(response, 404, { reason: "They're not in here anymore." });
        const words = wordsOfFile(bytes, personFolderOf(desk.chatsFolder, person));
        // Only read, not kept: Keani looks the words over before saving them.
        return words === null ? send(response, 422, { reason: "I couldn't read any words in that file. Paste them instead." }) : send(response, 200, { words });
      }
      if (method === "POST") {
        const body = await readBody(request);
        if (body === null) return send(response, 400, NOT_UNDERSTOOD);
        if (person === undefined) return send(response, ...addPerson(desk, body));
        if (what === undefined) return send(response, ...changePerson(desk, person, body));
        if (what === "answer") return send(response, ...startAnswer(desk, person));
        if (what === "write") return send(response, ...startResume(desk, person, body));
        if (what === "delete") return send(response, ...deletePerson(desk, person));
      }
    }
    // The classroom (step 168): blind A/B tests. A run starts only on Keani's tap; which side was trained stays here until a pick.
    function studyNowDoorsOf(desk: ReturnType<typeof deskNow>): StudyNowDoors {
      const now = new Date();
      const clockFile = clockStateFileOf(desk.chatsFolder);
      return {
        now,
        clockFile,
        movesFolder: movesFolderOf(hubDataFolderOf(desk.chatsFolder)),
        crew: crewOf(desk.claudeHome).map((agent) => agent.name),
        paused: () => crewRunPausedWords(desk.chatsFolder, now),
        stillRunning: (running) => clockJobStillRunning(desk.chatsFolder, running, now),
        start: (member) => startClockScript(workshopFolder, clockFile, SCHOOL_SCRIPT, ["--member", member]),
        jobEnded: (running) => logJobEnd(movesFolderOf(hubDataFolderOf(desk.chatsFolder)), running, jobEndOf(desk.chatsFolder, clockFile, running)),
      };
    }
    if (method === "GET" && path === "/api/class-tests") return send(response, 200, classroomOf(deskNow().chatsFolder));
    if (method === "POST" && path === "/api/class-tests/run") {
      const body = await readBody(request);
      if (body === null) return send(response, 400, NOT_UNDERSTOOD);
      const started = startClassTest(deskNow(), body.test);
      return send(response, started.started ? 200 : 409, started);
    }
    if (method === "POST" && path === "/api/class-tests/pick") {
      const body = await readBody(request);
      if (body === null) return send(response, 400, NOT_UNDERSTOOD);
      return send(response, ...pickClassTest(deskNow().chatsFolder, body.match, body.pick, new Date()));
    }
    if (method === "POST" && path === "/api/class-tests/add") {
      const body = await readBody(request);
      if (body === null) return send(response, 400, NOT_UNDERSTOOD);
      return send(response, ...addClassTest(deskNow(), body.member, body.ask));
    }
    if (method === "POST" && path === "/api/class-tests/remove") {
      const body = await readBody(request);
      if (body === null) return send(response, 400, NOT_UNDERSTOOD);
      return send(response, ...removeClassTest(deskNow().chatsFolder, body.test, new Date()));
    }
    if (method === "GET" && path.startsWith("/api/class-tests/")) {
      const file = classFileOf(deskNow().chatsFolder, path.slice("/api/class-tests/".length));
      if (file === null) return send(response, 404, { reason: "Nothing here." });
      response.writeHead(200, { ...SECURITY_HEADERS, "content-type": STATIC_TYPES[file.type], "cache-control": "no-store" });
      return void response.end(file.bytes);
    }
    if (method === "GET" && path === "/api/workshop") return send(response, 200, workshopOf(hubDataFolderOf(deskNow().chatsFolder), new Date()));
    if (method === "POST" && path === "/api/workshop/fix") {
      const body = await readBody(request);
      if (body === null) return send(response, 400, NOT_UNDERSTOOD);
      const { chatsFolder, now } = deskNow();
      const outcome = startWorkshopFix(chatsFolder, body, now);
      if (outcome.sent) fixMode.advance();
      return send(response, 200, outcome);
    }
    // Fix mode (step 179): what Keani says is wrong, the talk about it, and their yes.
    const fixAnswer = await fixMode.call(method, path, () => readBody(request));
    if (fixAnswer !== null) {
      if (!("picture" in fixAnswer)) return send(response, fixAnswer.status, fixAnswer.body);
      response.writeHead(200, { ...SECURITY_HEADERS, "content-type": STATIC_TYPES[".png"], "cache-control": "no-store" });
      return void response.end(fixAnswer.picture);
    }
    // Study now (step 174): Keani sends one member to class, through the clock's own state.
    if (method === "GET" && path === "/api/crew/study-now") return send(response, 200, studyNowOf(studyNowDoorsOf(deskNow())));
    if (method === "POST" && path === "/api/crew/study-now") {
      const body = await readBody(request);
      if (body === null) return send(response, 400, NOT_UNDERSTOOD);
      const started = startStudyNow(studyNowDoorsOf(deskNow()), body.member);
      return send(response, started.started ? 200 : 409, started);
    }
    if (method === "GET" && path === "/api/usage") return send(response, 200, phoneUsageOf(deskNow().chatsFolder, new Date()));
    // Settings (step 156): the crew clock's switch and what the crew may do.
    if (method === "GET" && path === "/api/settings") return send(response, 200, settingsOf(clockDoors, hubDataFolderOf(deskNow().chatsFolder)));
    if (method === "POST" && path === "/api/settings/crew") {
      const body = await readBody(request);
      const crew = switchCrewRule(hubDataFolderOf(deskNow().chatsFolder), body?.switch, body?.on);
      return crew === null ? send(response, 400, NOT_UNDERSTOOD) : send(response, 200, crew);
    }
    if (method === "POST" && path === "/api/settings/clock") {
      const body = await readBody(request);
      if (typeof body?.on !== "boolean") return send(response, 400, NOT_UNDERSTOOD);
      const stateFolder = dirname(clockStateFileOf(resolve(deskNow().chatsFolder)));
      return send(response, 200, switchCrewClock(body.on, clockDoors, () => ({ repo: workshopFolder, nodePath: process.execPath, stateFolder, path: process.env.PATH, frozen: process.env[FROZEN_PROJECTS_VARIABLE] })));
    }
    // The phone says when the whiteboard sheet closes, so the next open can flag what's new since.
    if (method === "POST" && path === "/api/whiteboard/seen") return send(response, 200, markWhiteboardSeen(join(hubDataFolderOf(deskNow().chatsFolder), WHITEBOARD_SEEN_FILE)));
    const money = phoneMoneyReadOf(method, path, moneyFolder);
    if (money !== null) return send(response, money[0], money[1]);
    const mailed = await phoneMailCall(method, path, () => readBody(request), deskNow, { tokenFile });
    if (mailed !== null) return send(response, ...mailed);
    const acted = await phoneActionCalls.call(method, path, request, deskNow);
    if (acted !== null) return send(response, ...acted);
    if (path === "/api/houses" && method === "GET") {
      const desk = deskNow();
      send(response, 200, { houses: housesOf(desk), crewOut: crewOutWordsOf(clockJobNow(desk.chatsFolder)), resting: restingNow(hubDataFolderOf(desk.chatsFolder)) });
      return;
    }
    // Each crew member's picked moves today, with why and what came of them (step 170).
    if (path === "/api/crew/moves" && method === "GET") {
      const desk = deskNow();
      const dataFolder = hubDataFolderOf(desk.chatsFolder);
      const places = { chatsFolder: desk.chatsFolder, clockFile: clockStateFileOf(desk.chatsFolder), movesFolder: movesFolderOf(dataFolder) };
      const midnight = new Date(desk.now.getFullYear(), desk.now.getMonth(), desk.now.getDate());
      const outcomes = jobOutcomesOf(places, readClockState(places.clockFile).running, (running) => clockJobStillRunning(desk.chatsFolder, running, desk.now), midnight);
      return send(response, 200, crewMovesTodayOf(places.movesFolder, desk.now, leadsTodayOf(dataFolder, desk.now), outcomes));
    }
    // Each member's debriefs with what they changed, and Keani's way to undo one (step 173).
    if (path === "/api/crew/debriefs" && method === "GET") return send(response, 200, debriefsNowOf(hubDataFolderOf(deskNow().chatsFolder)));
    if (path === "/api/crew/debriefs/put-back" && method === "POST") {
      const body = await readBody(request);
      if (typeof body?.id !== "string") return send(response, 400, NOT_UNDERSTOOD);
      const desk = deskNow();
      const answer = putDebriefBack({ dataFolder: hubDataFolderOf(desk.chatsFolder), claudeHome: desk.claudeHome }, body.id, desk.now);
      return send(response, answer.done ? 200 : 409, answer);
    }
    // The chat and hall screens don't read the houses, so they ask this alone.
    if (path === "/api/resting" && method === "GET") return send(response, 200, { resting: restingNow(hubDataFolderOf(deskNow().chatsFolder)) });
    const [, , houses, project, what, extra, ...more] = path.split("/");
    if (houses === "hall" && project === "voice" && extra === undefined) {
      await voiceCall(method, what, undefined, request, response);
      return;
    }
    if (houses === "hall" && project === "voice" && what === "hear" && more.length === 0) {
      await voiceCall(method, what, extra, request, response);
      return;
    }
    if (houses === "hall" && what === undefined) {
      const [status, body] = await hallCall(method, project, request);
      send(response, status, body);
      return;
    }
    if (houses === "street" && what === undefined) {
      const [status, body] = await streetCall(method, project, request);
      send(response, status, body);
      return;
    }
    if (houses !== "houses" || project === undefined || project === "" || more.length > 0) {
      send(response, 404, NOT_UNDERSTOOD);
      return;
    }
    const [status, body] = await houseCall(method, decodeURIComponent(project), what, extra, request);
    send(response, status, body);
  }

  const server = createServer((request, response) => {
    answer(request, response).catch((problem: unknown) => {
      if (problem instanceof BodyTooBig && !response.headersSent) {
        // The rest of the body is read and dropped so the phone gets to read this reason, then the connection closes.
        send(response, 413, { sent: false, reason: "That's too much for one message." }, { connection: "close" });
        return;
      }
      console.error(problem instanceof Error ? problem.message : String(problem));
      if (!response.headersSent) send(response, 500, { sent: false, reason: "The phone hub couldn't reach the house's crew." });
      else response.end();
    });
  });
  let pushTimer: NodeJS.Timeout | undefined;
  server.on("listening", () => {
    // Only the hub behind the https name sends, so a second hub on the same Mac never doubles a buzz.
    if (servedName === null) return;
    startObjectBuilds(hubDataFolderOf(deskNow().chatsFolder));
    pushTimer = setInterval(() => {
      for (const look of [fixMode.advance, checkForPushes, () => advanceResumes(deskNow())]) {
        try {
          look();
        } catch (problem) {
          console.error(problem instanceof Error ? problem.message : String(problem));
        }
      }
    }, pushCheckEveryMs);
    pushTimer.unref();
  });
  server.on("close", () => clearInterval(pushTimer));
  return server;
}
