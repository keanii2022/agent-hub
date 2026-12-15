// What hub:chat's read answers, and the desk every chat call works on, shared by
// the widget's chat command (house-chat.ts) and the phone server (step 61).

import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import { hubDatabasePath } from "../../lib/hub";
import {
  carryingChatLauncher,
  chatOfHouse,
  chatsFolderOf,
  claudeHomeFrom,
  isParallelRunning,
  type ChatDesk,
} from "./talk-to-house";
import { liveStreet } from "../../lib/hub/street-file";
import { chatPlanOf } from "../../lib/village/chat";
import { notifierFrom } from "./notices";
import { chatStatusOf, chatStatusOfAsync, parallelLineOf, workingCrewIn } from "./chat-status";
import { crewFilePath } from "../../lib/feed/translators/build-board-crew";
import { pinnedLinkOf } from "./pinned-link";
import { crewOf } from "./crew";
import { stepsLeftOf } from "./plan-brief";
import { shortOf } from "./reply-short";

export function deskNow(): ChatDesk {
  const { street, houses } = liveStreet();
  return {
    street,
    houses,
    chatsFolder: chatsFolderOf(hubDatabasePath()),
    claudeHome: claudeHomeFrom(),
    environment: process.env,
    launch: carryingChatLauncher,
    now: new Date(),
    notifier: notifierFrom(),
  };
}

function planStepsOf(desk: ChatDesk, project: string) {
  const folder = desk.street.find((house) => house.project === project)?.folder;
  if (folder === undefined) return null;
  const { plan } = projectPlanOf(project, folder);
  return typeof plan === "string" ? null : plan.steps;
}

function planOf(steps: ReturnType<typeof planStepsOf>) {
  return steps === null ? null : chatPlanOf(steps);
}

type StatusPlace = { chatsFolder: string; project: string; folder: string };

function readWith<Status>(desk: ChatDesk, project: string, statusOf: (place: StatusPlace, plan: ReturnType<typeof planOf>, key: string) => Status) {
  const steps = planStepsOf(desk, project);
  const plan = planOf(steps);
  const chat = chatOfHouse(desk, project);
  const folder = desk.street.find((house) => house.project === project)?.folder;
  const status =
    folder === undefined
      ? null
      : isParallelRunning(desk.chatsFolder, project)
        ? parallelLineOf(workingCrewIn(crewFilePath(), project, desk.houses))
        : statusOf({ chatsFolder: desk.chatsFolder, project, folder }, plan, `${chat.running}|${chat.turns.length}`);
  // The crew for the "send to…" picker, and the steps a Parallel run would build, for its confirm (step 65).
  const crew = crewOf(desk.claudeHome).map((member) => ({ agent: member.name, display: member.display }));
  const stepsLeft = steps === null ? null : stepsLeftOf(steps);
  // The phone shows each reply's short version and opens `text`, the whole reply, on a tap (step 125).
  const turns = chat.turns.map((turn) => (turn.who === "agent" ? { ...turn, short: shortOf(turn.text) } : turn));
  return { project, plan, ...chat, turns, status, pinned: pinnedLinkOf(desk.chatsFolder, project, chat.turns, chat.running), crew, stepsLeft };
}

export function readOf(desk: ChatDesk, project: string) {
  return readWith(desk, project, (place, plan, key) => chatStatusOf(place, plan, key));
}

/** readOf for the phone server: git runs without holding up the server's other calls. */
export async function readOfAsync(desk: ChatDesk, project: string) {
  const read = readWith(desk, project, (place, plan, key) => chatStatusOfAsync(place, plan, key));
  return { ...read, status: await read.status };
}
