import { agentOnLeg, agentWalkLeg, routeThrough } from "../characters/agent";
import type { RoundLeg } from "../characters/manager";
import type { PlacedHouse } from "../houses/place";
import type { Mailbox } from "../mail";
import type { Point, Rect } from "../plaza/layout";
import type { Facing } from "../routes";
import { MAILBOX_HEIGHT, MAILBOX_WIDTH, mailboxFoot } from "./sprites";
import { GO_BACK_IN_MS, PUT_DOWN_MS } from "./trip";

// Each house's mailbox, and the house's bot walking the crew's letter out to
// it. Like the paperwork, a walk is legs from a start time: the same moment
// always finds the bot on the same spot. Drawing only reads the scene parts.

export type MailLeg = RoundLeg & {
  /** The bot has the new letter in its hand. */
  readonly holdsLetter: boolean;
};

/** A house's bot out of its door for the mail. One at a time for each house. */
export type MailWalk = {
  readonly project: string;
  readonly legs: readonly MailLeg[];
  readonly onLeg: number;
  readonly legStartedAtMs: number;
};

export type MailState = {
  /** Each house's latest letter, by when it was written; null for none yet. Null until the hub says anything of mail. */
  readonly letters: ReadonlyMap<string, string | null> | null;
  readonly walks: readonly MailWalk[];
};

export const noMailYet: MailState = { letters: null, walks: [] };

/** Left of the door's middle: clear of the door, of the agent who hands paperwork over beside it, and of the props on the right. */
const MAILBOX_LEFT_OF_DOOR = 26;
const BOT_LEFT_OF_DOOR = 13;
/** A click a little wider than the box itself, so it is easy to hit. */
const CLICK_MARGIN = 2;
const MAIL_STEP_OUT_MS = 600;
/** Waiting at the mailbox lasts until the news says the letter is in or the crew gave up. */
const UNTIL_THE_NEWS_SAYS = Number.POSITIVE_INFINITY;

/** The middle of the mailbox post's foot, on the yard in front of the house. */
export function mailboxFootOf(house: PlacedHouse): Point {
  return { x: house.doorstep.x - MAILBOX_LEFT_OF_DOOR, y: house.footY };
}

/** Where the bot's feet stand to reach the mailbox: beside it, between it and the door. */
export function mailBotSpotOf(house: PlacedHouse): Point {
  return { x: house.doorstep.x - BOT_LEFT_OF_DOOR, y: house.doorstep.y };
}

export function mailboxBoundsOf(house: PlacedHouse): Rect {
  const foot = mailboxFootOf(house);
  return {
    x: foot.x - mailboxFoot.x - CLICK_MARGIN,
    y: foot.y - mailboxFoot.y - CLICK_MARGIN,
    width: MAILBOX_WIDTH + 2 * CLICK_MARGIN,
    height: MAILBOX_HEIGHT + 2 * CLICK_MARGIN,
  };
}

/** A letter the owner hasn't opened: written after the last one opened for that house, or none opened yet. */
export function isUnread(writtenAt: string, lastOpenedWrittenAt: string | null | undefined): boolean {
  if (!lastOpenedWrittenAt) return true;
  return Date.parse(writtenAt) > Date.parse(lastOpenedWrittenAt);
}

/** The houses whose letter changed since the last news said: a new one has landed. None on the first news. */
export function newLettersIn(before: MailState["letters"], mailboxes: readonly Mailbox[]): string[] {
  if (before === null) return [];
  return mailboxes
    .filter((box) => box.letter !== null && before.has(box.project) && before.get(box.project) !== box.letter.writtenAt)
    .map((box) => box.project);
}

function legsOut(house: PlacedHouse, holdsLetter: boolean): MailLeg[] {
  return [
    {
      atHouse: house,
      at: house.doorstep,
      facing: "down",
      activity: "stepping out",
      doing: `stepping out of ${house.name} for the mail`,
      lastsMs: MAIL_STEP_OUT_MS,
      holdsLetter,
    },
    {
      ...agentWalkLeg(routeThrough([house.doorstep, mailBotSpotOf(house)]), `walking to ${house.name}'s mailbox`, null),
      holdsLetter,
    },
  ];
}

function waitingAtTheMailbox(house: PlacedHouse): MailLeg {
  return {
    atHouse: house,
    at: mailBotSpotOf(house),
    facing: "left",
    activity: "waiting",
    doing: `waiting at ${house.name}'s mailbox for the crew's letter`,
    lastsMs: UNTIL_THE_NEWS_SAYS,
    holdsLetter: false,
  };
}

function droppingTheLetter(house: PlacedHouse): MailLeg {
  return {
    atHouse: house,
    at: mailBotSpotOf(house),
    facing: "left",
    activity: "putting paperwork down",
    doing: `putting a letter in ${house.name}'s mailbox`,
    lastsMs: PUT_DOWN_MS,
    holdsLetter: true,
  };
}

function legsHome(house: PlacedHouse): MailLeg[] {
  return [
    {
      ...agentWalkLeg(routeThrough([mailBotSpotOf(house), house.doorstep]), `walking back to ${house.name}`, house),
      holdsLetter: false,
    },
    {
      atHouse: house,
      at: house.doorstep,
      facing: "up",
      activity: "going back in",
      doing: `going back into ${house.name}`,
      lastsMs: GO_BACK_IN_MS,
      holdsLetter: false,
    },
  ];
}

function walkOf(house: PlacedHouse, legs: MailLeg[], atMs: number, onLeg = 0): MailWalk {
  return { project: house.project ?? "", legs, onLeg, legStartedAtMs: atMs };
}

/** The walk with its wait at the mailbox swapped for `then`, starting now if it was already waiting. */
function afterTheWait(walk: MailWalk, then: MailLeg[], atMs: number): MailWalk {
  const waitAt = walk.legs.findIndex((leg) => leg.lastsMs === UNTIL_THE_NEWS_SAYS);
  if (waitAt < 0) return walk;
  const legs = [...walk.legs.slice(0, waitAt), ...then];
  return walk.onLeg < waitAt ? { ...walk, legs } : { ...walk, legs, onLeg: waitAt, legStartedAtMs: atMs };
}

/** The walk as it stands at `atMs`, or null once the bot is back in. */
function walkAt(walk: MailWalk, atMs: number): MailWalk | null {
  let { onLeg, legStartedAtMs } = walk;
  while (atMs >= legStartedAtMs + walk.legs[onLeg].lastsMs) {
    legStartedAtMs += walk.legs[onLeg].lastsMs;
    onLeg += 1;
    if (onLeg === walk.legs.length) return null;
  }
  return onLeg === walk.onLeg ? walk : { ...walk, onLeg, legStartedAtMs };
}

export function mailAt(mail: MailState, atMs: number): MailState {
  const walks = mail.walks.flatMap((walk) => walkAt(walk, atMs) ?? []);
  const same = walks.length === mail.walks.length && walks.every((walk, index) => walk === mail.walks[index]);
  return same ? mail : { ...mail, walks };
}

/**
 * The hub's mailboxes at `atMs`: a bot goes out to wait at the mailbox while
 * the crew writes, and a new letter is walked out and dropped in. On the first
 * news nothing walks: a bot already out is found waiting at its mailbox.
 */
export function mailAfterNews(
  mail: MailState,
  mailboxes: readonly Mailbox[],
  atMs: number,
  houses: readonly PlacedHouse[],
): MailState {
  const delivered = new Set(newLettersIn(mail.letters, mailboxes));
  const isFirstNews = mail.letters === null;
  const walks: MailWalk[] = [];
  for (const house of houses) {
    const box = mailboxes.find((mailbox) => house.project !== null && mailbox.project === house.project);
    if (box === undefined) continue;
    const walk = mail.walks.find((out) => out.project === box.project);
    if (delivered.has(box.project)) {
      walks.push(
        walk === undefined
          ? walkOf(house, [...legsOut(house, true), droppingTheLetter(house), ...legsHome(house)], atMs)
          : afterTheWait(walk, [droppingTheLetter(house), ...legsHome(house)], atMs),
      );
    } else if (box.fetching && walk === undefined) {
      const legs = [...legsOut(house, false), waitingAtTheMailbox(house)];
      walks.push(walkOf(house, legs, atMs, isFirstNews ? legs.length - 1 : 0));
    } else if (!box.fetching && walk !== undefined) {
      // The crew came back with nothing new: the bot goes home empty-handed.
      walks.push(afterTheWait(walk, legsHome(house), atMs));
    } else if (walk !== undefined) {
      walks.push(walk);
    }
  }
  const letters = new Map(mailboxes.map((box) => [box.project, box.letter?.writtenAt ?? null]));
  // The page hands the same news on every frame: nothing new keeps the same state.
  const sameLetters =
    mail.letters !== null &&
    mail.letters.size === letters.size &&
    [...letters].every(([project, writtenAt]) => mail.letters?.get(project) === writtenAt);
  const sameWalks = walks.length === mail.walks.length && walks.every((walk, index) => walk === mail.walks[index]);
  if (sameLetters && sameWalks) return mail;
  return { letters: sameLetters ? mail.letters : letters, walks };
}

/** A bot is walking: standing at the mailbox waiting moves nothing, so the page may stop drawing. */
export function mailIsMoving(mail: MailState): boolean {
  return mail.walks.some((walk) => walk.legs[walk.onLeg].lastsMs !== UNTIL_THE_NEWS_SAYS);
}

/** The letter is still on its way to the box: its flag waits for it. */
function letterIsComing(walk: MailWalk): boolean {
  return walk.legs.slice(walk.onLeg).some((leg) => leg.activity === "putting paperwork down");
}

export type MailboxInScene = { readonly house: PlacedHouse; readonly flagIsUp: boolean };

export type MailBot = {
  readonly house: PlacedHouse;
  /** The middle of its feet. */
  readonly at: Point;
  readonly facing: Facing;
  readonly holdsLetter: boolean;
};

/**
 * A mailbox for each house the hub keeps mail for. `lastOpened` is the
 * `writtenAt` of the letter the owner last opened at each house.
 */
export function mailboxesIn(
  mail: MailState,
  houses: readonly PlacedHouse[],
  lastOpened: Readonly<Record<string, string>>,
): MailboxInScene[] {
  const letters = mail.letters;
  if (letters === null) return [];
  return houses.flatMap((house) => {
    if (house.project === null || !letters.has(house.project)) return [];
    const writtenAt = letters.get(house.project) ?? null;
    const walk = mail.walks.find((out) => out.project === house.project);
    const flagIsUp = writtenAt !== null && isUnread(writtenAt, lastOpened[house.project]) && !(walk && letterIsComing(walk));
    return [{ house, flagIsUp }];
  });
}

export function mailBotsIn(mail: MailState, atMs: number, houses: readonly PlacedHouse[]): MailBot[] {
  return mail.walks.flatMap((walk) => {
    const house = houses.find((placed) => placed.project === walk.project);
    if (house === undefined) return [];
    const leg = walk.legs[walk.onLeg];
    const { at, facing } = agentOnLeg(leg, atMs - walk.legStartedAtMs);
    return [{ house, at, facing, holdsLetter: leg.holdsLetter }];
  });
}
