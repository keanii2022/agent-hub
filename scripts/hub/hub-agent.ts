// The phone hub as a launchd agent (step 74): launchd starts it at login and
// again whenever it dies, on loopback behind `tailscale serve`, with the
// dev server preview. Written by `npm run hub:install`, never by the hub itself.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { PHONE_HOST, PHONE_PORT, servedNameRefusal } from "./phone-api";
import { PREVIEW_PORT } from "./phone-preview";

export const HUB_AGENT_LABEL = "local.agent-hub.phone";
export const HUB_AGENT_LOG = join("data", "phone-hub.log");

export function launchAgentsFolderOf(home: string = homedir()): string {
  return join(home, "Library", "LaunchAgents");
}

export function hubAgentFileOf(folder: string): string {
  return join(folder, `${HUB_AGENT_LABEL}.plist`);
}

export type CommandRun = (program: string, args: readonly string[]) => { ok: boolean; output: string };

export const commandRun: CommandRun = (program, args) => {
  const ran = spawnSync(program, args, { encoding: "utf8" });
  return { ok: ran.status === 0, output: `${ran.stdout ?? ""}${ran.stderr ?? ""}`.trim() };
};

/** Why the agent can't serve `servedName`, or null when it can: the same rule as hub:phone's --served-name on loopback. */
export function hubAgentRefusal(servedName: string): string | null {
  return servedNameRefusal(servedName, PHONE_HOST);
}

/** The command launchd runs: hub:phone's own node line from package.json, with node's full path and loopback pinned. */
export function hubAgentArgsOf(repo: string, nodePath: string, servedName: string, previewPort: number = PREVIEW_PORT): string[] {
  const scripts = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  const [program, ...args] = scripts["hub:phone"].trim().split(/\s+/);
  if (program !== "node") throw new Error(`package.json's hub:phone doesn't start with node: ${scripts["hub:phone"]}`);
  return [nodePath, ...args, "--host", PHONE_HOST, "--served-name", servedName, "--preview-port", String(previewPort)];
}

/** launchd starts agents with a bare PATH, so node's own folder goes first and the rest of today's PATH follows. */
export function agentPathOf(nodePath: string, path: string | undefined): string {
  return [...new Set([dirname(nodePath), ...(path ?? "").split(":"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].filter((part) => part !== ""))].join(":");
}

function xml(words: string): string {
  return words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export type HubAgentPlace = { repo: string; nodePath: string; servedName: string; path?: string; notifier?: string; previewPort?: number };

export function hubAgentPlistOf({ repo, nodePath, servedName, path, notifier, previewPort }: HubAgentPlace): string {
  const strings = (list: readonly string[]) => list.map((each) => `\t\t<string>${xml(each)}</string>`).join("\n");
  const environment: [string, string][] = [["PATH", agentPathOf(nodePath, path)], ...(notifier === undefined ? [] : [["HUB_NOTIFIER", notifier] as [string, string]])];
  const log = join(repo, HUB_AGENT_LOG);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>${HUB_AGENT_LABEL}</string>
\t<key>ProgramArguments</key>
\t<array>
${strings(hubAgentArgsOf(repo, nodePath, servedName, previewPort))}
\t</array>
\t<key>WorkingDirectory</key>
\t<string>${xml(repo)}</string>
\t<key>EnvironmentVariables</key>
\t<dict>
${environment.map(([name, value]) => `\t\t<key>${name}</key>\n\t\t<string>${xml(value)}</string>`).join("\n")}
\t</dict>
\t<key>RunAtLoad</key>
\t<true/>
\t<key>KeepAlive</key>
\t<true/>
\t<key>StandardOutPath</key>
\t<string>${xml(log)}</string>
\t<key>StandardErrorPath</key>
\t<string>${xml(log)}</string>
</dict>
</plist>
`;
}

export type HubAgentDoors = { folder: string; uid: number; run: CommandRun };
export type HubAgentOutcome = { done: boolean; said: string[]; ran: string[] };

function runAndNote(doors: HubAgentDoors, ran: string[], program: string, args: readonly string[]): { ok: boolean; output: string } {
  ran.push([program, ...args.map((arg) => (/^[\w./:@=-]+$/.test(arg) ? arg : JSON.stringify(arg)))].join(" "));
  return doors.run(program, args);
}

export function installHubAgent(place: HubAgentPlace, doors: HubAgentDoors): HubAgentOutcome {
  const servedName = place.servedName.toLowerCase();
  const refused = hubAgentRefusal(servedName);
  if (refused !== null) return { done: false, said: [refused], ran: [] };
  const previewPort = place.previewPort ?? PREVIEW_PORT;
  if (!Number.isInteger(previewPort) || previewPort < 1024 || previewPort > 65535 || previewPort === PHONE_PORT) return { done: false, said: [`--preview-port ${previewPort} can't be used: pick a free port from 1024 up, not the hub's own.`], ran: [] };
  const file = hubAgentFileOf(doors.folder);
  mkdirSync(doors.folder, { recursive: true });
  mkdirSync(join(place.repo, "data"), { recursive: true });
  writeFileSync(file, hubAgentPlistOf({ ...place, servedName }));
  const ran: string[] = [];
  // A hub the agent already runs is stopped first, so the new plist is the one launchd loads.
  runAndNote(doors, ran, "launchctl", ["bootout", `gui/${doors.uid}/${HUB_AGENT_LABEL}`]);
  const loaded = runAndNote(doors, ran, "launchctl", ["bootstrap", `gui/${doors.uid}`, file]);
  const said = [`Wrote ${file}: the hub on 127.0.0.1 for https://${servedName}, preview on 127.0.0.1:${previewPort}, log in ${join(place.repo, HUB_AGENT_LOG)}.`];
  said.push(loaded.ok ? "launchd started it, and starts it again at login or if it stops." : `launchd didn't load it: ${loaded.output || "no reason given"}`);
  return { done: loaded.ok, said, ran };
}

export function uninstallHubAgent(doors: HubAgentDoors): HubAgentOutcome {
  const file = hubAgentFileOf(doors.folder);
  const ran: string[] = [];
  runAndNote(doors, ran, "launchctl", ["bootout", `gui/${doors.uid}/${HUB_AGENT_LABEL}`]);
  if (!existsSync(file)) return { done: true, said: ["The hub agent is stopped; there was no plist to remove."], ran };
  const trashed = runAndNote(doors, ran, "osascript", ["-e", `tell application "Finder" to delete POSIX file ${JSON.stringify(file)}`]);
  return { done: trashed.ok, said: [trashed.ok ? `Stopped the hub agent and moved ${file} to the Trash.` : `Stopped the hub agent, but couldn't move ${file} to the Trash: ${trashed.output}`], ran };
}
