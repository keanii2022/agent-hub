// The widget's chat box (steps 50, 54 and 55): talks to one house's crew and prints the
// outcome as one line of JSON. Run straight with node by the widget, like its refresh.
//   send <project> <message as base64> [<screenshot id>]
//                                        starts one reply (the message is base64 so no shell ever reads it),
//                                        with the screenshot sent before it, if any
//   parallel <project>                   the Parallel button (step 60d): /parallel to the builder, for that run only
//                                        with worktrees, commits and merges allowed and a longer clock
//   screenshot <project> <id> <n> <base64>   piece n of a screenshot (step 60): a shell command carries only so much
//   show-screenshot <project> <file>     a kept screenshot as a data URL, for its thumbnail
//   read <project>                       the plan, the conversation, whether a reply is coming, the status
//                                        strip and the pinned phone link (step 60b)
//   unpin <project>                      the owner's × on the pinned phone link
//   stop <project>                       stops a reply that is still coming (the Stop button)
//   answer <project> <id> allow|deny     the owner's click on a request the reply waits for
//   open <project>                       opens the full view: a terminal with the last answering agent's session
// Only the hub's own chat notes are written; the project's folder is only where claude runs.

import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import { hubDatabasePath } from "../../lib/hub";
import {
  addScreenshotPart,
  answerHouseApproval,
  carryingChatLauncher,
  chatOfHouse,
  chatsFolderOf,
  claudeHomeFrom,
  isParallelRunning,
  openFullView,
  runParallel,
  screenshotOf,
  sendToHouse,
  stopHouseChat,
  terminalOpener,
  type ChatDesk,
} from "./talk-to-house";
import { liveStreet } from "../../lib/hub/street-file";
import { chatPlanOf } from "../../lib/village/chat";
import { notifierFrom } from "./notices";
import { chatStatusOf, parallelLineOf, workingCrewIn } from "./chat-status";
import { crewFilePath } from "../../lib/feed/translators/build-board-crew";
import { pinnedLinkOf, unpinLink } from "./pinned-link";
import { crewOf } from "./crew";
import { stepsLeftOf } from "./plan-brief";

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
    notifier: notifierFrom(),
  };
}

function planStepsOf(desk: ChatDesk, project: string) {
  const folder = desk.street.find((house) => house.project === project)?.folder;
  if (folder === undefined) return null;
  const { plan } = projectPlanOf(project, folder);
  return typeof plan === "string" ? null : plan.steps;
}

function readOf(desk: ChatDesk, project: string) {
  const steps = planStepsOf(desk, project);
  const plan = steps === null ? null : chatPlanOf(steps);
  const chat = chatOfHouse(desk, project);
  const folder = desk.street.find((house) => house.project === project)?.folder;
  const status =
    folder === undefined
      ? null
      : isParallelRunning(desk.chatsFolder, project)
        ? parallelLineOf(workingCrewIn(crewFilePath(), project, desk.houses))
        : chatStatusOf({ chatsFolder: desk.chatsFolder, project, folder }, plan, `${chat.running}|${chat.turns.length}`);
  // The crew for the "send to…" picker, and the steps a Parallel run would build, for its confirm (step 65).
  const crew = crewOf(desk.claudeHome).map((member) => ({ agent: member.name, display: member.display }));
  const stepsLeft = steps === null ? null : stepsLeftOf(steps);
  return { project, plan, ...chat, status, pinned: pinnedLinkOf(desk.chatsFolder, project, chat.turns, chat.running), crew, stepsLeft };
}

function answer([what, project, message, ...rest]: string[]): unknown {
  if (project === undefined || project.trim() === "") return NOT_UNDERSTOOD;
  if (what === "answer" && message !== undefined && rest.length === 1) return answerHouseApproval(deskNow(), project, message, rest[0]);
  if (what === "screenshot" && message !== undefined && rest.length === 2) return addScreenshotPart(chatsFolderOf(hubDatabasePath()), project, message, rest[0], rest[1]);
  const desk = deskNow();
  if (what === "send" && message !== undefined && rest.length <= 1) {
    return sendToHouse(desk, project, Buffer.from(message, "base64").toString("utf8"), { screenshot: rest[0] });
  }
  if (rest.length > 0) return NOT_UNDERSTOOD;
  if (what === "show-screenshot" && message !== undefined) return screenshotOf(desk.chatsFolder, project, message);
  if (message !== undefined) return NOT_UNDERSTOOD;
  if (what === "read") return readOf(desk, project);
  if (what === "parallel") return runParallel(desk, project);
  if (what === "unpin") return unpinLink(desk.chatsFolder, project);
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
