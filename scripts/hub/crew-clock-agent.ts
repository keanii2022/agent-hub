// The crew clock as a launchd agent (step 92): launchd runs one tick of
// `crew:clock` every 15 minutes while the Mac is awake. It replaces the money
// crew's own 2-hour schedule, so turning the clock on turns that one off.
// Loading it is the owner's call, since it spends the owner's limit on its own:
//   npm run crew:clock:install              writes the plist and loads it
//   npm run crew:clock:install -- --write   writes the plist next to the clock's state only, to read
//                                           first (a plist in LaunchAgents would load at the next login)
//   npm run crew:clock:install -- --off     stops it and moves the plist to the Trash
// --folder <dir> writes somewhere other than ~/Library/LaunchAgents.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hubDatabasePath } from "../../lib/hub";
import { unscheduleMoneyAgent } from "../money/agent";
import { clockStateFileOf } from "./crew-clock";
import { FROZEN_PROJECTS_VARIABLE } from "./improve-round";
import { agentPathOf, commandRun, launchAgentsFolderOf, type CommandRun } from "./hub-agent";
import { chatsFolderOf } from "./talk-to-house";

export const CLOCK_AGENT_LABEL = "local.agent-hub.crew-clock";
export const CLOCK_TICK_SECONDS = 15 * 60;

export function clockAgentFileOf(folder: string): string {
  return join(folder, `${CLOCK_AGENT_LABEL}.plist`);
}

/** crew:clock's own node line from package.json, with node's full path. */
export function clockAgentArgsOf(repo: string, nodePath: string): string[] {
  const scripts = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  const [program, ...args] = scripts["crew:clock"].trim().split(/\s+/);
  if (program !== "node") throw new Error(`package.json's crew:clock doesn't start with node: ${scripts["crew:clock"]}`);
  return [nodePath, ...args];
}

function xml(words: string): string {
  return words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** `stateFolder` holds the clock's state and its log: the chats folder's parent. */
/** `frozen` is HUB_FROZEN_PROJECTS from the shell that turned the clock on, carried into launchd, which starts with no environment. */
export type ClockAgentPlace = { repo: string; nodePath: string; stateFolder: string; path?: string; frozen?: string };

export function clockAgentPlistOf({ repo, nodePath, stateFolder, path, frozen }: ClockAgentPlace): string {
  const frozenEntry = frozen === undefined || frozen.trim() === "" ? "" : `\n\t\t<key>${FROZEN_PROJECTS_VARIABLE}</key>\n\t\t<string>${xml(frozen)}</string>`;
  const strings = clockAgentArgsOf(repo, nodePath).map((each) => `\t\t<string>${xml(each)}</string>`).join("\n");
  const log = join(stateFolder, "crew-clock.log");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>${CLOCK_AGENT_LABEL}</string>
\t<key>ProgramArguments</key>
\t<array>
${strings}
\t</array>
\t<key>WorkingDirectory</key>
\t<string>${xml(repo)}</string>
\t<key>EnvironmentVariables</key>
\t<dict>
\t\t<key>PATH</key>
\t\t<string>${xml(agentPathOf(nodePath, path))}</string>${frozenEntry}
\t</dict>
\t<key>StartInterval</key>
\t<integer>${CLOCK_TICK_SECONDS}</integer>
\t<key>RunAtLoad</key>
\t<true/>
\t<key>StandardOutPath</key>
\t<string>${xml(log)}</string>
\t<key>StandardErrorPath</key>
\t<string>${xml(log)}</string>
</dict>
</plist>
`;
}

export type ClockAgentDoors = { folder: string; uid: number; run: CommandRun };
export type ClockAgentOutcome = { done: boolean; said: string[]; ran: string[] };

export function writeClockAgent(place: ClockAgentPlace, doors: ClockAgentDoors): string {
  const file = clockAgentFileOf(doors.folder);
  mkdirSync(doors.folder, { recursive: true });
  writeFileSync(file, clockAgentPlistOf(place));
  return file;
}

export function installClockAgent(place: ClockAgentPlace, doors: ClockAgentDoors): ClockAgentOutcome {
  const moneyOff = unscheduleMoneyAgent(doors);
  const file = writeClockAgent(place, doors);
  const ran = [...moneyOff.ran];
  const target = `gui/${doors.uid}`;
  // A clock already loaded is stopped first, so the new plist is the one launchd uses.
  ran.push(`launchctl bootout ${target}/${CLOCK_AGENT_LABEL}`);
  doors.run("launchctl", ["bootout", `${target}/${CLOCK_AGENT_LABEL}`]);
  // A clock turned off with `launchctl disable` refuses bootstrap until it's enabled again.
  ran.push(`launchctl enable ${target}/${CLOCK_AGENT_LABEL}`);
  doors.run("launchctl", ["enable", `${target}/${CLOCK_AGENT_LABEL}`]);
  ran.push(`launchctl bootstrap ${target} ${file}`);
  const loaded = doors.run("launchctl", ["bootstrap", target, file]);
  return {
    done: loaded.ok,
    said: [
      ...moneyOff.said,
      loaded.ok ? `The crew clock ticks every ${CLOCK_TICK_SECONDS / 60} minutes while the Mac is awake.` : `launchd didn't load it: ${loaded.output || "no reason given"}`,
    ],
    ran,
  };
}

export function uninstallClockAgent(doors: ClockAgentDoors): ClockAgentOutcome {
  const file = clockAgentFileOf(doors.folder);
  const ran = [`launchctl bootout gui/${doors.uid}/${CLOCK_AGENT_LABEL}`];
  doors.run("launchctl", ["bootout", `gui/${doors.uid}/${CLOCK_AGENT_LABEL}`]);
  if (!existsSync(file)) return { done: true, said: ["The crew clock is off; there was no plist to remove."], ran };
  ran.push(`osascript (move ${file} to the Trash)`);
  const trashed = doors.run("osascript", ["-e", `tell application "Finder" to delete POSIX file ${JSON.stringify(file)}`]);
  return { done: trashed.ok, said: [trashed.ok ? `The crew clock is off and ${file} is in the Trash.` : `The clock is off, but ${file} didn't go to the Trash: ${trashed.output}`], ran };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const folderAt = args.indexOf("--folder");
  const folder = folderAt !== -1 && args[folderAt + 1] !== undefined ? resolve(args[folderAt + 1]) : launchAgentsFolderOf();
  if (process.getuid === undefined) {
    console.error("crew:clock:install sets up a macOS launchd agent; this isn't macOS.");
    process.exitCode = 1;
  } else {
    const doors = { folder, uid: process.getuid(), run: commandRun };
    const stateFolder = dirname(clockStateFileOf(resolve(chatsFolderOf(hubDatabasePath()))));
    const place = { repo: process.cwd(), nodePath: process.execPath, stateFolder, path: process.env.PATH, frozen: process.env[FROZEN_PROJECTS_VARIABLE] };
    if (args.includes("--off")) {
      const outcome = uninstallClockAgent(doors);
      for (const line of outcome.said) console.log(line);
      if (!outcome.done) process.exitCode = 1;
    } else if (args.includes("--write")) {
      const into = folderAt === -1 ? stateFolder : folder;
      console.log(`Wrote ${writeClockAgent(place, { ...doors, folder: into })}. Not loaded.`);
    } else {
      const outcome = installClockAgent(place, doors);
      for (const line of outcome.said) console.log(line);
      if (!outcome.done) process.exitCode = 1;
      else console.log("Turn it off with: npm run crew:clock:install -- --off");
    }
  }
}
