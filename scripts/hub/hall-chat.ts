// The widget's community hall (step 77c): the hall's engine (hall.ts) as shell
// commands, each printing its outcome as one line of JSON. Run straight with
// node by the widget, like house-chat.ts.
//   read                    the hall as it is now: the topic, its turns, whether the room is answering
//   send <base64 message>   the owner's message to the room (base64 so no shell ever reads it)
//   stop                    stops the room's reply
//   new                     starts a new topic
//   open <topic id>         reopens a past topic
//   keep                    keeps the topic as a readable note
//   idea <base64 text>      drops an idea on the hall's ideas list
//   full-view               opens a terminal resuming the topic's own session

import { deskNow } from "./chat-read";
import { addHallIdea, hallNowOf, keepHallTopic, newHallTopic, openHallFullView, openHallTopic, sendToHall, stopHall } from "./hall";
import { terminalOpener } from "./talk-to-house";

const NOT_UNDERSTOOD = { sent: false, reason: "The hall sent something the hub didn't understand." };

const fromBase64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

function answer([what, word, ...rest]: string[]): unknown {
  if (rest.length > 0) return NOT_UNDERSTOOD;
  if (word !== undefined) {
    if (word.trim() === "") return NOT_UNDERSTOOD;
    if (what === "send") return sendToHall(deskNow(), fromBase64(word));
    if (what === "open") return openHallTopic(deskNow(), word);
    if (what === "idea") return addHallIdea(deskNow(), fromBase64(word));
    return NOT_UNDERSTOOD;
  }
  if (what === "read") return hallNowOf(deskNow());
  if (what === "stop") return stopHall(deskNow());
  if (what === "new") return newHallTopic(deskNow());
  if (what === "keep") return keepHallTopic(deskNow());
  if (what === "full-view") return openHallFullView(deskNow(), terminalOpener);
  return NOT_UNDERSTOOD;
}

try {
  console.log(JSON.stringify(answer(process.argv.slice(2))));
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  console.log(JSON.stringify({ sent: false, reason: "The hall couldn't reach the crew." }));
  process.exitCode = 1;
}
