// The hub's MCP server: lets a Claude session read the village, report in,
// see who on the crew is working, and read and tick the projects' plans, over stdio. Run it with `npm run --silent mcp`. Stdout carries only the
// protocol, so anything else goes to stderr.

import { createInterface } from "node:readline";
import { configuredRealFeeds, hubDatabasePath, hubFrozenAt } from "../lib/hub";
import { openHubStore } from "../lib/store";
import { plansFolderFrom } from "../lib/village/clipboard";
import { liveStreet } from "../lib/hub/street-file";
import { crewFilePath } from "../lib/feed/translators/build-board-crew";
import { answerLine } from "./json-rpc";
import { HUB_TOOLS, type HubTools } from "./tools";

// One feed list for the server's whole life: each project's asks command then
// runs in the background at its own pace, not once per tool call.
const realFeeds = configuredRealFeeds();

const hub: HubTools = {
  openStore: () => openHubStore(hubDatabasePath()),
  now: () => hubFrozenAt() ?? new Date(),
  realFeeds: () => realFeeds,
  houses: () => liveStreet().houses,
  // npm runs the server from the hub's own folder, so that is where its own plan is.
  plans: () => ({ plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd() }),
  crewFile: () => crewFilePath(process.env),
};

const lines = createInterface({ input: process.stdin });
lines.on("line", (text) => {
  if (text.trim() === "") return;
  const reply = answerLine(text, HUB_TOOLS, hub);
  if (reply !== null) process.stdout.write(`${JSON.stringify(reply)}\n`);
});
