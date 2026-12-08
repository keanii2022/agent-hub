// The hub's MCP server: lets a Claude session read the village and report in,
// over stdio. Run it with `npm run --silent mcp`. Stdout carries only the
// protocol, so anything else goes to stderr.

import { createInterface } from "node:readline";
import { configuredRealFeeds, hubDatabasePath, hubFrozenAt } from "../lib/demo";
import { openHubStore } from "../lib/store";
import { answerLine } from "./json-rpc";
import { HUB_TOOLS, type HubTools } from "./tools";

const hub: HubTools = {
  openStore: () => openHubStore(hubDatabasePath()),
  now: () => hubFrozenAt() ?? new Date(),
  realFeeds: () => configuredRealFeeds(),
};

const lines = createInterface({ input: process.stdin });
lines.on("line", (text) => {
  if (text.trim() === "") return;
  const reply = answerLine(text, HUB_TOOLS, hub);
  if (reply !== null) process.stdout.write(`${JSON.stringify(reply)}\n`);
});
