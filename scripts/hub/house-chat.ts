// The widget's chat box (steps 50, 54 and 55): talks to one house's crew and prints the
// outcome as one line of JSON. Run straight with node by the widget, like its refresh.
//   send <project> <message as base64>   starts one reply (the message is base64 so no shell ever reads it)
//   read <project>                       the plan, the conversation, and whether a reply is coming
//   stop <project>                       stops a reply that is still coming (the Stop button)
//   answer <project> <id> allow|deny     the owner's click on a request the reply waits for
//   open <project>                       opens the full view: a terminal with the last answering agent's session
// Only the hub's own chat notes are written; the project's folder is only where claude runs.

import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import { hubDatabasePath } from "../../lib/hub";
import {
  answerHouseApproval,
  carryingChatLauncher,
  chatOfHouse,
  chatsFolderOf,
  claudeHomeFrom,
  openFullView,
  sendToHouse,
  stopHouseChat,
  terminalOpener,
  type ChatDesk,
} from "./talk-to-house";
import { liveStreet } from "../../lib/hub/street-file";
import { chatPlanOf } from "../../lib/village/chat";

const NOT_UNDERSTOOD = { sent: false, reason: "The chat box sent something the hub didn't understand." };

function deskNow(): ChatDesk {
  const { street, houses } = liveStreet();
  return {
    street,
    houses,
    chatsFolder: chatsFolderOf(hubDatabasePath()),
    claudeHome: claudeHomeFrom(),
    environment: process.env,
    launch: carryingChatLauncher,
    now: new Date(),
  };
}

function planOf(desk: ChatDesk, project: string) {
  const folder = desk.street.find((house) => house.project === project)?.folder;
  if (folder === undefined) return null;
  const { plan } = projectPlanOf(project, folder);
  return typeof plan === "string" ? null : chatPlanOf(plan.steps);
}

function answer([what, project, message, ...rest]: string[]): unknown {
  if (project === undefined || project.trim() === "") return NOT_UNDERSTOOD;
  if (what === "answer" && message !== undefined && rest.length === 1) return answerHouseApproval(deskNow(), project, message, rest[0]);
  if (rest.length > 0) return NOT_UNDERSTOOD;
  const desk = deskNow();
  if (what === "send" && message !== undefined) return sendToHouse(desk, project, Buffer.from(message, "base64").toString("utf8"));
  if (message !== undefined) return NOT_UNDERSTOOD;
  if (what === "read") return { project, plan: planOf(desk, project), ...chatOfHouse(desk, project) };
  if (what === "stop") return stopHouseChat(desk, project);
  if (what === "open") return openFullView(desk, project, terminalOpener);
  return NOT_UNDERSTOOD;
}

try {
  console.log(JSON.stringify(answer(process.argv.slice(2))));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  console.log(JSON.stringify({ sent: false, reason: "The chat couldn't reach the house's crew." }));
  process.exitCode = 1;
}
