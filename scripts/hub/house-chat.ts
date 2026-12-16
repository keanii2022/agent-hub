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

import { hubDatabasePath } from "../../lib/hub";
import {
  addScreenshotPart,
  answerHouseApproval,
  chatsFolderOf,
  openFullView,
  runParallel,
  screenshotOf,
  sendToHouse,
  stopHouseChat,
  terminalOpener,
} from "./talk-to-house";
import { unpinLink } from "./pinned-link";
import { deskNow, readOf } from "./chat-read";

const NOT_UNDERSTOOD = { sent: false, reason: "The chat box sent something the hub didn't understand." };

function answer([what, project, message, ...rest]: string[]): unknown {
  if (project === undefined || project.trim() === "") return NOT_UNDERSTOOD;
  if (what === "answer" && message !== undefined && rest.length === 1) return answerHouseApproval(deskNow(), project, message, rest[0]);
  if (what === "screenshot" && message !== undefined && rest.length === 2) return addScreenshotPart(chatsFolderOf(hubDatabasePath()), project, message, rest[0], rest[1]);
  const desk = deskNow();
  if (what === "send" && message !== undefined && rest.length <= 1) {
    return sendToHouse(desk, project, Buffer.from(message, "base64").toString("utf8"), { screenshots: rest[0] === undefined ? [] : [rest[0]] });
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
