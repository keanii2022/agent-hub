import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { turnsToSpeak } from "../../phone/voice.js";
import { crewOf } from "../../scripts/hub/crew";
import { hallNowOf, roomTurnsOf } from "../../scripts/hub/hall";
import { answerHallHandoff, handoffVoiceOf } from "../../scripts/hub/hall-handoff";
import { sessionFileOf, type ChatDesk, type ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { writeInventedCrew } from "./crew-fixture";

const AT = "2026-12-14T10:00:00.000Z";
const TOPIC = "00000000-0000-4000-8000-000000000001";
const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Hall = { desk: ChatDesk; launched: ChatToLaunch[]; options: { hubFolder: string; makeId: () => string }; folderOf(project: string): string; roomSaid(owner: string, room: string): void };

/** An invented hub with three projects on the street, one frozen; the launcher only writes down what it was handed. */
function inventedHall(): Hall {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-handoff-"));
  temporaryFolders.push(root);
  const claudeHome = join(root, "claude-home");
  const hubFolder = join(root, "agent-hub");
  mkdirSync(hubFolder, { recursive: true });
  writeInventedCrew(claudeHome);
  const projects = ["boxcutter", "demo-day", "old-shop"];
  for (const project of projects) mkdirSync(join(root, "Projects", project), { recursive: true });
  const launched: ChatToLaunch[] = [];
  let made = 0;
  const makeId = () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;
  const desk: ChatDesk = {
    street: projects.map((project) => ({ project, folder: join(root, "Projects", project) })),
    houses: [],
    chatsFolder: join(root, "data", "chats"),
    claudeHome,
    environment: { HOME: root, HUB_PROJECTS_FOLDERS: join(root, "Projects"), HUB_FROZEN_PROJECTS: "old-shop" },
    launch: (chat) => (launched.push(chat), process.pid),
    now: new Date(AT),
    notifier: null,
  };
  return {
    desk,
    launched,
    options: { hubFolder, makeId },
    folderOf: (project) => realpathSync(join(root, "Projects", project)),
    roomSaid(owner, room) {
      const file = sessionFileOf(claudeHome, hubFolder, TOPIC);
      mkdirSync(dirname(file), { recursive: true });
      const lines = [
        { type: "user", timestamp: AT, message: { role: "user", content: owner } },
        { type: "assistant", timestamp: AT, message: { role: "assistant", content: [{ type: "text", text: room }] } },
      ];
      writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
    },
  };
}

function handoffsOf(hall: Hall) {
  return hallNowOf(hall.desk, hall.options).turns.filter((turn) => turn.who === "handoff");
}

describe("the room's HANDOFF line", () => {
  it("becomes a hand-off turn with the project and the job", () => {
    const crew = crewOf(inventedHall().desk.claudeHome);
    expect(roomTurnsOf("@hexx: That's boxcutter's, I'd take it.\nHANDOFF: boxcutter | fix the footer", crew, AT)).toEqual([
      { who: "agent", agent: "hexx", name: "Hexx", text: "That's boxcutter's, I'd take it.", at: AT },
      { who: "handoff", project: "boxcutter", job: "fix the footer", text: "boxcutter: fix the footer", at: AT },
    ]);
  });

  it("tells the room which projects take a job and which are frozen", () => {
    const voice = handoffVoiceOf(inventedHall().desk);
    expect(voice).toContain("Projects that can take a job: boxcutter, demo-day.");
    expect(voice).toMatch(/Frozen, never handed off: .*old-shop/);
    expect(voice).toContain("data-operations");
  });
});

describe("a hand-off from the hall", () => {
  it("picks the project the room named, written any which way, and waits without starting anything", () => {
    const hall = inventedHall();
    hall.roomSaid("have boxcutter fix the footer", "@hexx: Boxcutter's. Waiting on your yes.\nHANDOFF: Box Cutter | fix the footer");
    const [handoff] = handoffsOf(hall);
    expect(handoff).toMatchObject({ project: "boxcutter", job: "fix the footer", state: "waiting" });
    expect(handoffsOf(hall)).toEqual([handoff]);
    expect(hall.launched).toEqual([]);
  });

  it("sends the job to that project's house chat on yes, once", () => {
    const hall = inventedHall();
    hall.roomSaid("have demo-day fix the footer", "@hexx: On it after your yes.\nHANDOFF: demo-day | fix the footer on the landing page");
    const [handoff] = handoffsOf(hall);
    expect(answerHallHandoff(hall.desk, String(handoff.id), "yes")).toEqual({ answered: true, sent: true });
    expect(hall.launched).toHaveLength(1);
    expect(hall.launched[0].folder).toBe(hall.folderOf("demo-day"));
    expect(hall.launched[0].command.at(-1)).toBe("fix the footer on the landing page");
    expect(handoffsOf(hall)[0].state).toBe("sent");
    expect(answerHallHandoff(hall.desk, String(handoff.id), "yes")).toEqual({ answered: false, reason: "That hand-off isn't waiting any more." });
    expect(hall.launched).toHaveLength(1);
  });

  it("drops it on no, and nothing starts", () => {
    const hall = inventedHall();
    hall.roomSaid("have boxcutter fix the footer", "@hexx: Yours to call.\nHANDOFF: boxcutter | fix the footer");
    const [handoff] = handoffsOf(hall);
    expect(answerHallHandoff(hall.desk, String(handoff.id), "no")).toEqual({ answered: true, sent: false });
    expect(handoffsOf(hall)[0].state).toBe("dropped");
    expect(answerHallHandoff(hall.desk, String(handoff.id), "yes")).toMatchObject({ answered: false });
    expect(hall.launched).toEqual([]);
  });

  it("refuses a frozen or unknown project in words, with nothing to say yes to", () => {
    const hall = inventedHall();
    hall.roomSaid("have old-shop and data-operations and nowhere do things", "@hexx: Hm.\nHANDOFF: old-shop | redo the cart\nHANDOFF: data-operations | clean the tables\nHANDOFF: nowhere | build it");
    const refused = handoffsOf(hall);
    expect(refused.map((turn) => [turn.state, turn.reason, turn.id])).toEqual([
      ["refused", "old-shop is frozen, so nothing was handed off.", undefined],
      ["refused", "data-operations is frozen, so nothing was handed off.", undefined],
      ["refused", "nowhere isn't one of your projects, so nothing was handed off.", undefined],
    ]);
    expect(hall.launched).toEqual([]);
  });

  it("says out loud that it waits on the owner's yes, in the voice of whoever spoke before it", () => {
    const hall = inventedHall();
    hall.roomSaid("have boxcutter fix the footer", "@hexx: Boxcutter's.\nHANDOFF: boxcutter | fix the footer");
    const { turns } = hallNowOf(hall.desk, hall.options);
    const { speak } = turnsToSpeak(turns, false, 1);
    expect(speak.map((line: { agent: string; text: string }) => [line.agent, line.text])).toEqual([
      ["hexx", "Boxcutter's."],
      ["hexx", "Waiting on your yes. Tap it on the phone and it goes to boxcutter."],
    ]);
  });
});
