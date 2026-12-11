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
import { chatStatusOf, parallelLineOf, workingCrewIn } from "./chat-status";
import { crewFilePath } from "../../lib/feed/translators/build-board-crew";
import { pinnedLinkOf } from "./pinned-link";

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

function planOf(desk: ChatDesk, project: string) {
  const folder = desk.street.find((house) => house.project === project)?.folder;
  if (folder === undefined) return null;
  const { plan } = projectPlanOf(project, folder);
  return typeof plan === "string" ? null : chatPlanOf(plan.steps);
}

export function readOf(desk: ChatDesk, project: string) {
  const plan = planOf(desk, project);
  const chat = chatOfHouse(desk, project);
  const folder = desk.street.find((house) => house.project === project)?.folder;
  const status =
    folder === undefined
      ? null
      : isParallelRunning(desk.chatsFolder, project)
        ? parallelLineOf(workingCrewIn(crewFilePath(), project, desk.houses))
        : chatStatusOf({ chatsFolder: desk.chatsFolder, project, folder }, plan, `${chat.running}|${chat.turns.length}`);
  return { project, plan, ...chat, status, pinned: pinnedLinkOf(desk.chatsFolder, project, chat.turns, chat.running) };
}

