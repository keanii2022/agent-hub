// Keeps the phone hub up (step 74): a launchd agent that runs it on loopback
// for `tailscale serve`, at login and again whenever it stops.
//   npm run hub:install -- <mac>.<tailnet>.ts.net [--preview-port <n>]   writes the plist and loads it
//   npm run hub:install -- --uninstall                                   stops it and moves the plist to the Trash
// --folder <dir> writes somewhere other than ~/Library/LaunchAgents.

import { HUB_AGENT_LABEL, commandRun, installHubAgent, launchAgentsFolderOf, uninstallHubAgent, type HubAgentOutcome } from "./hub-agent";
import { PREVIEW_PORT } from "./phone-preview";

type Asked = { uninstall: boolean; servedName: string | null; previewPort: number; folder: string };

function askedFrom(args: readonly string[]): Asked | string {
  const asked: Asked = { uninstall: false, servedName: null, previewPort: PREVIEW_PORT, folder: launchAgentsFolderOf() };
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at];
    if (word === "--uninstall") asked.uninstall = true;
    else if (word === "--folder" && args[at + 1] !== undefined) asked.folder = args[++at];
    else if (word === "--preview-port" && /^\d+$/.test(args[at + 1] ?? "")) asked.previewPort = Number(args[++at]);
    else if (!word.startsWith("-") && asked.servedName === null) asked.servedName = word;
    else return `hub:install doesn't understand "${word}". Try: <mac>.<tailnet>.ts.net, --uninstall, --preview-port <n>, --folder <dir>.`;
  }
  if (!asked.uninstall && asked.servedName === null) return "hub:install needs the served name, like: npm run hub:install -- mac.tailnet.ts.net";
  return asked;
}

function tell(outcome: HubAgentOutcome): void {
  for (const line of outcome.said) console.log(line);
  for (const line of outcome.ran) console.log(`  ran: ${line}`);
  if (!outcome.done) process.exitCode = 1;
}

const asked = askedFrom(process.argv.slice(2));
if (typeof asked === "string") {
  console.error(asked);
  process.exitCode = 1;
} else if (process.getuid === undefined) {
  console.error("hub:install sets up a macOS launchd agent; this isn't macOS.");
  process.exitCode = 1;
} else {
  const doors = { folder: asked.folder, uid: process.getuid(), run: commandRun };
  if (asked.uninstall) tell(uninstallHubAgent(doors));
  else {
    const notifier = process.env.HUB_NOTIFIER;
    tell(installHubAgent({ repo: process.cwd(), nodePath: process.execPath, servedName: asked.servedName ?? "", path: process.env.PATH, notifier, previewPort: asked.previewPort }, doors));
    console.log("Stop any hub:phone started by hand first: two hubs can't share port 4180.");
    console.log(`Stop it with: npm run hub:install -- --uninstall (label ${HUB_AGENT_LABEL}).`);
  }
}
