// The hub's MCP server: lets a Claude session read the village, report in,
// see who on the crew is working, and read and tick the projects' plans, over stdio. Run it with `npm run --silent mcp`. Stdout carries only the
// protocol, so anything else goes to stderr. Started by a house chat (step 55)
// with HUB_CHAT_APPROVALS set, it offers only the permission tool.

import { createInterface } from "node:readline";
import { configuredRealFeeds, hubDatabasePath, hubFrozenAt } from "../lib/hub";
import { openHubStore } from "../lib/store";
import { plansFolderFrom } from "../lib/village/clipboard";
import { liveStreet } from "../lib/hub/street-file";
import { crewFilePath } from "../lib/feed/translators/build-board-crew";
import { CHAT_APPROVALS_VARIABLE, chatApprovalsPlaceFrom } from "../scripts/hub/chat-approvals";
import { answerLine } from "./json-rpc";
import { permissionTool, realAskingClock } from "./permission-tool";
import { HUB_TOOLS, type HubTools } from "./tools";

const chatPlace = chatApprovalsPlaceFrom(process.env[CHAT_APPROVALS_VARIABLE]);

// One feed list for the server's whole life: each project's asks command then
// runs in the background at its own pace, not once per tool call. A chat's
// server reads no feeds.
const realFeeds = chatPlace === null ? configuredRealFeeds() : [];

const hub: HubTools = {
  openStore: () => openHubStore(hubDatabasePath()),
  now: () => hubFrozenAt() ?? new Date(),
  realFeeds: () => realFeeds,
  houses: () => liveStreet().houses,
  // npm runs the server from the hub's own folder, so that is where its own plan is.
  plans: () => ({ plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd() }),
  crewFile: () => crewFilePath(process.env),
  chatApprovals: () => (chatPlace === null ? null : { place: chatPlace, ...realAskingClock() }),
};
const tools = chatPlace === null ? HUB_TOOLS : [permissionTool];

let waiting = 0;
const lines = createInterface({ input: process.stdin });
lines.on("line", (text) => {
  if (text.trim() === "") return;
  const reply = answerLine(text, tools, hub);
  if (reply === null) return;
  if (!(reply instanceof Promise)) {
    process.stdout.write(`${JSON.stringify(reply)}\n`);
    return;
  }
  waiting += 1;
  void reply.then((ready) => {
    waiting -= 1;
    process.stdout.write(`${JSON.stringify(ready)}\n`);
  });
});
// When claude ends (or is stopped), nobody is left to hear a request still waiting for the owner.
lines.on("close", () => {
  if (waiting > 0) process.exit(0);
});
