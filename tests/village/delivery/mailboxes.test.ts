import { describe, expect, it } from "vitest";
import {
  anythingIsMoving,
  deliveryAfter,
  deliverySceneOf,
  deliveryStartingAt,
  isUnread,
  mailboxBoundsOf,
  newLettersIn,
  type DeliveryState,
} from "../../../lib/village/delivery";
import { villageHouses } from "../../../lib/village/houses";
import type { MailLetter, Mailbox } from "../../../lib/village/mail";
import type { VillageState } from "../../../lib/village/state/village-state";
import { teamHouse, TEAM_PROJECT } from "./helpers";

function letterAt(writtenAt: string, project: string = TEAM_PROJECT): MailLetter {
  return { project, writtenAt, what: "A pager.", youCan: [], cantYet: [], waitingOnYou: [], now: null, next: [], done: 1, total: 3, planNotes: [] };
}

function boxes(letter: MailLetter | null, fetching = false): Mailbox[] {
  return [{ project: TEAM_PROJECT, letter, fetching }];
}

function heard(state: DeliveryState, atMs: number, mailboxes: Mailbox[]): DeliveryState {
  const village = { asOf: "2026-12-12T10:00:00.000Z", projects: [], mailboxes } as unknown as VillageState;
  return deliveryAfter(state, { type: "news", atMs, waiting: [], village });
}

const sceneOf = (state: DeliveryState, opened: Record<string, string> = {}) => deliverySceneOf(state, villageHouses, opened);
const flagOf = (state: DeliveryState, opened: Record<string, string> = {}) =>
  sceneOf(state, opened).mailboxes.find((box) => box.house.project === TEAM_PROJECT)?.flagIsUp;

describe("an unread letter", () => {
  it("is any letter when none was opened at that house", () => {
    expect(isUnread("2026-12-12T09:00:00.000Z", undefined)).toBe(true);
  });

  it("is a letter written after the one last opened, and not the one opened", () => {
    expect(isUnread("2026-12-12T09:00:00.000Z", "2026-12-11T09:00:00.000Z")).toBe(true);
    expect(isUnread("2026-12-12T09:00:00.000Z", "2026-12-12T09:00:00.000Z")).toBe(false);
  });
});

describe("a new letter landing", () => {
  it("is nothing on the first news, however many letters there are", () => {
    expect(newLettersIn(null, boxes(letterAt("2026-12-12T09:00:00.000Z")))).toEqual([]);
  });

  it("is a house whose letter was written at another moment than last time", () => {
    const before = new Map([[TEAM_PROJECT, "2026-12-11T09:00:00.000Z"]]);
    expect(newLettersIn(before, boxes(letterAt("2026-12-12T09:00:00.000Z")))).toEqual([TEAM_PROJECT]);
    expect(newLettersIn(before, boxes(letterAt("2026-12-11T09:00:00.000Z")))).toEqual([]);
  });

  it("counts a first letter at a house that had none", () => {
    expect(newLettersIn(new Map([[TEAM_PROJECT, null]]), boxes(letterAt("2026-12-12T09:00:00.000Z")))).toEqual([TEAM_PROJECT]);
  });
});

describe("the mailbox in the village", () => {
  it("only stands where the hub keeps mail", () => {
    expect(sceneOf(deliveryStartingAt(0)).mailboxes).toEqual([]);
    const state = heard(deliveryStartingAt(0), 0, boxes(null));
    expect(sceneOf(state).mailboxes.map((box) => box.house.project)).toEqual([TEAM_PROJECT]);
    expect(flagOf(state)).toBe(false);
  });

  it("raises its flag for a letter not yet opened, and lowers it once opened", () => {
    const writtenAt = "2026-12-12T09:00:00.000Z";
    const state = heard(deliveryStartingAt(0), 0, boxes(letterAt(writtenAt)));
    expect(flagOf(state)).toBe(true);
    expect(flagOf(state, { [TEAM_PROJECT]: writtenAt })).toBe(false);
  });

  it("is clicked a little wider than it is drawn, in front of the house", () => {
    const bounds = mailboxBoundsOf(teamHouse);
    expect(bounds.y + bounds.height).toBeGreaterThan(teamHouse.footY);
    expect(bounds.x + bounds.width).toBeLessThan(teamHouse.door.x);
  });
});

describe("the bot with the mail", () => {
  const old = "2026-12-11T09:00:00.000Z";
  const fresh = "2026-12-12T09:00:00.000Z";

  it("is found waiting at the mailbox when the bots are already out at the first news, and keeps nothing drawing", () => {
    const state = heard(deliveryStartingAt(0), 0, boxes(letterAt(old), true));
    expect(sceneOf(state).mailBots).toHaveLength(1);
    expect(anythingIsMoving(state, { busyHousesMove: false })).toBe(false);
  });

  it("walks out while the crew writes, then waits", () => {
    const quiet = heard(deliveryStartingAt(0), 0, boxes(letterAt(old)));
    const out = heard(quiet, 100, boxes(letterAt(old), true));
    expect(anythingIsMoving(out, { busyHousesMove: false })).toBe(true);
    const waiting = deliveryAfter(out, { type: "time passed", atMs: 5_000 });
    expect(sceneOf(waiting).mailBots).toHaveLength(1);
    expect(anythingIsMoving(waiting, { busyHousesMove: false })).toBe(false);
  });

  it("walks a new letter out, the flag going up only once it is in, then goes back in", () => {
    const quiet = heard(deliveryStartingAt(0), 0, boxes(letterAt(old)));
    const opened = { [TEAM_PROJECT]: old };
    const landing = heard(quiet, 100, boxes(letterAt(fresh)));
    expect(sceneOf(landing, opened).mailBots[0].holdsLetter).toBe(true);
    expect(flagOf(landing, opened)).toBe(false);
    expect(anythingIsMoving(landing, { busyHousesMove: false })).toBe(true);

    const done = deliveryAfter(landing, { type: "time passed", atMs: 10_000 });
    expect(sceneOf(done, opened).mailBots).toEqual([]);
    expect(flagOf(done, opened)).toBe(true);
    expect(anythingIsMoving(done, { busyHousesMove: false })).toBe(false);
  });

  it("drops the letter from where it waited when the crew's letter lands", () => {
    const waiting = heard(deliveryStartingAt(0), 0, boxes(letterAt(old), true));
    const landing = heard(waiting, 100, boxes(letterAt(fresh)));
    const [bot] = sceneOf(landing).mailBots;
    expect(bot.holdsLetter).toBe(true);
    expect(bot.facing).toBe("left");
  });

  it("goes back in empty-handed when the crew stops without a new letter", () => {
    const waiting = heard(deliveryStartingAt(0), 0, boxes(letterAt(old), true));
    const gaveUp = heard(waiting, 100, boxes(letterAt(old)));
    expect(sceneOf(gaveUp).mailBots[0].holdsLetter).toBe(false);
    expect(sceneOf(deliveryAfter(gaveUp, { type: "time passed", atMs: 10_000 })).mailBots).toEqual([]);
  });

  it("keeps the same state when the same news comes again", () => {
    const state = heard(deliveryStartingAt(0), 0, boxes(letterAt(old)));
    expect(heard(state, 0, boxes(letterAt(old))).mail).toBe(state.mail);
  });
});
