// The rest of the widget on the phone (step 73c): decision asks, the run
// button and a screenshot sent with a message. Every call names a house on
// the street, an ask the phone was shown, or one of that ask's own choices;
// nothing here takes a command, a path or shell words from the phone. The
// run is the house's own wake from the hub's config, and a screenshot lands
// where the widget's do, under a name the hub picks.

import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { decideAtTheDesk } from "../../lib/decisions/decide";
import { deskDoors } from "../../lib/decisions/desk-doors";
import { liveStreet } from "../../lib/hub/street-file";
import { NOTE_MAX_LENGTH, type DecisionOutcome } from "../../lib/decisions/words";
import { configuredRealFeeds, hubDatabasePath, hubFrozenAt, lookAtRealFeeds, villageNow } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { NOTE_NEEDED, asksFrom, type Ask } from "../../lib/village/asks";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { readAheadForSearch } from "./crew-notebook";
import { carryingLauncher, hubRunsFolder, runStatus, startRun, type RunLauncher } from "./run-house";
import { logHubEvent } from "./hub-events";
import { redraftOf, sendBack, type Redraft } from "./send-back";
import { addScreenshotPart, PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE, PICTURES_TOO_BIG_TOGETHER_WORDS, sendToHouse, type ChatDesk } from "./talk-to-house";
import { crewPausedWords, pushCrewWindow, unpushCrewWindow } from "./window-budget";

export type DecisionRequest = { project: string; lineId: string; choice: string; note?: string };

/** What the actions reach outside the chat desk; the tests hand in their own. */
export type PhoneActionDoors = {
  asksNow: (desk: ChatDesk) => Ask[];
  decide: (request: DecisionRequest) => Promise<DecisionOutcome>;
  runsFolder: string;
  launch: RunLauncher;
};

export type ActionReply = [status: number, body: unknown, headers?: Record<string, string>];

/** One phone picture after the browser shrinks it; the widget's own cap (5 MB) is for full-size pastes. */
export const PHONE_SCREENSHOT_BYTES_AT_MOST = 3 * 1024 * 1024;
// Base64 is 4/3 the size, plus room for the message and the JSON around it.
const ATTACH_BODY_BYTES_AT_MOST = Math.ceil((PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE * 4) / 3) + 64 * 1024;
const SMALL_BODY_BYTES_AT_MOST = 16 * 1024;

const IMAGE_OPENINGS = [
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  [0xff, 0xd8, 0xff],
];

const NOT_UNDERSTOOD = { sent: false, reason: "The phone sent something the hub didn't understand." };
const TOO_BIG = { sent: false, reason: `That picture is too big: ${PHONE_SCREENSHOT_BYTES_AT_MOST / 1024 / 1024} MB at most.` };
const TOO_BIG_TOGETHER = { sent: false, reason: PICTURES_TOO_BIG_TOGETHER_WORDS };
const NOT_AN_IMAGE = { sent: false, reason: "Only a PNG or JPG picture can be sent." };

/** The hub's own record, street config and runs folder: what the phone server uses outside the tests. */
export function hubActionDoors(): PhoneActionDoors {
  const now = () => hubFrozenAt() ?? new Date();
  return {
    asksNow(desk) {
      const store = openHubStore(hubDatabasePath());
      try {
        const realFeeds = lookAtRealFeeds(configuredRealFeeds(process.env, { houses: desk.houses, now }));
        return asksFrom(villageNow({ store, now: now(), realFeeds, houses: desk.houses }));
      } finally {
        store.close();
      }
    },
    async decide(request) {
      const store = openHubStore(hubDatabasePath());
      try {
        return await decideAtTheDesk({ store, doors: deskDoors(liveStreet().houses), now: now() }, request);
      } finally {
        store.close();
      }
    },
    runsFolder: hubRunsFolder(),
    launch: carryingLauncher(),
  };
}

/** One ask as the phone shows it: the whole draft and every choice's own words, before anything is sent. */
export function phoneAskOf(ask: Ask, redraft: Redraft | null = null) {
  return {
    project: ask.project,
    askId: ask.lineId,
    from: ask.from,
    type: ask.type,
    title: ask.title,
    fullText: ask.fullText,
    waitedMs: ask.waitedMs,
    isUrgent: ask.isUrgent,
    choices: ask.stamps.map((stamp) => ({ id: stamp.choice.id, label: stamp.choice.label, words: stamp.words, role: stamp.role, needsNote: stamp.needsNote })),
    redraft,
  };
}

type BodyRead = { body: Record<string, unknown> | null } | "too big";

function readJson(request: IncomingMessage, bytesAtMost: number): Promise<BodyRead> {
  return new Promise((done) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on("data", (part: Buffer) => {
      size += part.length;
      if (size <= bytesAtMost) parts.push(part);
    });
    // The rest of a body too big is read and dropped, so the phone gets to read why before the connection closes.
    request.on("end", () => {
      if (size > bytesAtMost) return done("too big");
      try {
        const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
        done({ body: typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null });
      } catch {
        done({ body: null });
      }
    });
    request.on("error", () => done({ body: null }));
  });
}

function isImage(bytes: Buffer): boolean {
  return IMAGE_OPENINGS.some((opening) => opening.every((byte, at) => bytes[at] === byte));
}

const isBase64 = (text: string) => text.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(text);

/**
 * The phone's actions, kept between calls so an answer can only go to an
 * ask this phone was shown in full. `call` answers a path it owns, or null
 * so the phone server carries on with its own routes.
 */
export function phoneActions(doors: PhoneActionDoors) {
  const shownAsks = new Set<string>();

  function onStreet(desk: ChatDesk, project: unknown): project is string {
    return typeof project === "string" && desk.street.some((house) => house.project === project);
  }

  function asksOnStreet(desk: ChatDesk): Ask[] {
    return doors.asksNow(desk).filter((ask) => onStreet(desk, ask.project));
  }

  async function answerAsk(desk: ChatDesk, request: IncomingMessage): Promise<ActionReply> {
    const read = await readJson(request, SMALL_BODY_BYTES_AT_MOST);
    if (read === "too big") return [413, NOT_UNDERSTOOD, { connection: "close" }];
    const { project, askId, choice, note } = read.body ?? {};
    if (typeof askId !== "string" || typeof choice !== "string" || (note !== undefined && typeof note !== "string")) return [400, NOT_UNDERSTOOD];
    // Every answer that reaches the hub goes in its diary, taken or not, so a lost answer can be traced.
    const answered = (status: number, outcome: string, body: object): ActionReply => {
      logHubEvent(desk.chatsFolder, {
        kind: "answered",
        project: typeof project === "string" ? project : undefined,
        words: `Phone answer ${choice} on ${askId}: ${outcome}`,
        askLineId: askId,
        choice,
        hadNote: typeof note === "string" && note.trim() !== "",
        outcome,
      });
      return [status, body];
    };
    const refused = (status: number, reason: string) => answered(status, reason, { sent: false, reason });
    if (!onStreet(desk, project)) return refused(404, "That house isn't on the street.");
    const ask = asksOnStreet(desk).find((each) => each.project === project && each.lineId === askId);
    if (ask === undefined) return refused(404, "That ask isn't waiting any more.");
    if (!shownAsks.has(ask.key)) return refused(409, "Open the ask and read it first.");
    const stamp = ask.stamps.find((each) => each.choice.id === choice);
    if (stamp === undefined) return refused(400, "That isn't one of this ask's answers.");
    const kept = note?.trim() ?? "";
    if (stamp.needsNote && kept === "") return refused(400, NOTE_NEEDED);
    if (kept.length > NOTE_MAX_LENGTH) return refused(400, `A note is ${NOTE_MAX_LENGTH} letters at most.`);
    const outcome = await doors.decide({ project, lineId: askId, choice, ...(kept !== "" && { note: kept }) });
    if ("answer" in outcome) shownAsks.delete(ask.key);
    // Only once the project took the answer: a refused one changed nothing to rework.
    const sentBack = outcome.outcome === "accepted" ? sendBack(desk, ask, stamp, kept) : null;
    return answered(200, outcome.outcome, sentBack === null ? outcome : { ...outcome, sentBack });
  }

  async function runHouse(desk: ChatDesk, project: string, request: IncomingMessage): Promise<ActionReply> {
    const read = await readJson(request, SMALL_BODY_BYTES_AT_MOST);
    if (read === "too big") return [413, NOT_UNDERSTOOD, { connection: "close" }];
    if (read.body?.confirm !== true) return [400, { outcome: "not_understood", words: "A run needs a yes first." }];
    const outcome = startRun({ houses: desk.houses, runsFolder: doors.runsFolder, launch: doors.launch, now: desk.now, resting: () => crewPausedWords(desk.chatsFolder, desk.now) }, [project]);
    return [outcome.outcome === "started" ? 200 : 409, outcome];
  }

  async function attach(desk: ChatDesk, project: string, request: IncomingMessage): Promise<ActionReply> {
    const read = await readJson(request, ATTACH_BODY_BYTES_AT_MOST);
    if (read === "too big") return [413, TOO_BIG_TOGETHER, { connection: "close" }];
    const { message, image, images: many } = read.body ?? {};
    // A page from before several pictures could go sends one `image`.
    const images: unknown = many ?? (image === undefined ? undefined : [image]);
    if (typeof message !== "string" || !Array.isArray(images) || images.length === 0 || !images.every((each) => typeof each === "string" && isBase64(each))) return [400, NOT_UNDERSTOOD];
    // Every picture is checked before any is kept, so a bad one doesn't leave the others behind.
    const pictures = (images as string[]).map((each) => Buffer.from(each, "base64"));
    if (pictures.some((bytes) => bytes.length > PHONE_SCREENSHOT_BYTES_AT_MOST)) return [413, TOO_BIG];
    if (pictures.reduce((total, bytes) => total + bytes.length, 0) > PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE) return [413, TOO_BIG_TOGETHER];
    if (!pictures.every(isImage)) return [415, NOT_AN_IMAGE];
    const ids: string[] = [];
    for (const each of images as string[]) {
      const id = randomUUID();
      const added = addScreenshotPart(desk.chatsFolder, project, id, "0", each);
      if (!added.added) return [400, { sent: false, reason: added.reason }];
      ids.push(id);
    }
    await readAheadForSearch(hubDataFolderOf(desk.chatsFolder), message);
    return [200, sendToHouse(desk, project, message, { screenshots: ids })];
  }

  async function call(method: string, path: string, request: IncomingMessage, deskNow: () => ChatDesk): Promise<ActionReply | null> {
    if (path === "/api/asks" && method === "GET") {
      const desk = deskNow();
      const asks = asksOnStreet(desk);
      for (const ask of asks) shownAsks.add(ask.key);
      return [200, { asks: asks.map((ask) => phoneAskOf(ask, redraftOf(desk, ask))) }];
    }
    if (path === "/api/asks/answer" && method === "POST") return answerAsk(deskNow(), request);
    if (path === "/api/runs" && method === "GET") {
      const desk = deskNow();
      return [200, { runs: runStatus(desk.houses, doors.runsFolder).filter((run) => onStreet(desk, run.project)) }];
    }
    if (path === "/api/crew-window/push" && method === "POST") {
      const desk = deskNow();
      const window = pushCrewWindow(desk.chatsFolder, desk.now);
      return window === null ? [409, { pushed: false, reason: "There's no reading of this window yet, so there's nothing to push past." }] : [200, window];
    }
    if (path === "/api/crew-window/unpush" && method === "POST") {
      const desk = deskNow();
      return [200, unpushCrewWindow(desk.chatsFolder, desk.now)];
    }
    const [, , houses, project, what, ...more] = path.split("/");
    if (houses !== "houses" || method !== "POST" || more.length > 0 || (what !== "run" && what !== "attach")) return null;
    const name = decodeURIComponent(project ?? "");
    const desk = deskNow();
    if (!onStreet(desk, name)) return [404, { sent: false, reason: `${name} has no house on the street.` }];
    return what === "run" ? runHouse(desk, name, request) : attach(desk, name, request);
  }

  return { call };
}
