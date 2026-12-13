// The money crew's schedule (step 79): a launchd agent that starts one run
// every 2 hours on weekdays in work hours. The run itself sits out when the
// Mac is on battery. Loading it is the owner's call, since it spends the
// owner's limit on its own:
//   npm run money:schedule              writes the plist and loads it
//   npm run money:schedule -- --write   writes the plist into the money crew's folder only, to read
//                                       first (a plist in LaunchAgents would load at the next login)
//   npm run money:schedule -- --off     stops it and moves the plist to the Trash
// --folder <dir> writes somewhere other than ~/Library/LaunchAgents.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { moneyFolderFrom, MONEY_FOLDER_VARIABLE } from "../../lib/money/lanes";
import { agentPathOf, commandRun, launchAgentsFolderOf, type CommandRun } from "../hub/hub-agent";

export const MONEY_AGENT_LABEL = "local.agent-hub.money-crew";
export const MONEY_RUN_HOURS = [9, 11, 13, 15, 17] as const;
/** launchd's Weekday: 1 is Monday, 5 is Friday. */
export const MONEY_RUN_WEEKDAYS = [1, 2, 3, 4, 5] as const;

export function moneyAgentFileOf(folder: string): string {
  return join(folder, `${MONEY_AGENT_LABEL}.plist`);
}

/** money:run's own node line from package.json, with node's full path. */
export function moneyAgentArgsOf(repo: string, nodePath: string): string[] {
  const scripts = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  const [program, ...args] = scripts["money:run"].trim().split(/\s+/);
  if (program !== "node") throw new Error(`package.json's money:run doesn't start with node: ${scripts["money:run"]}`);
  return [nodePath, ...args];
}

function xml(words: string): string {
  return words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export type MoneyAgentPlace = { repo: string; nodePath: string; moneyFolder: string; path?: string };

export function moneyAgentPlistOf({ repo, nodePath, moneyFolder, path }: MoneyAgentPlace): string {
  const strings = moneyAgentArgsOf(repo, nodePath).map((each) => `\t\t<string>${xml(each)}</string>`).join("\n");
  const times = MONEY_RUN_WEEKDAYS.flatMap((weekday) =>
    MONEY_RUN_HOURS.map((hour) => `\t\t<dict>\n\t\t\t<key>Weekday</key>\n\t\t\t<integer>${weekday}</integer>\n\t\t\t<key>Hour</key>\n\t\t\t<integer>${hour}</integer>\n\t\t\t<key>Minute</key>\n\t\t\t<integer>0</integer>\n\t\t</dict>`),
  ).join("\n");
  const log = join(moneyFolder, ".run.log");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>${MONEY_AGENT_LABEL}</string>
\t<key>ProgramArguments</key>
\t<array>
${strings}
\t</array>
\t<key>WorkingDirectory</key>
\t<string>${xml(repo)}</string>
\t<key>EnvironmentVariables</key>
\t<dict>
\t\t<key>PATH</key>
\t\t<string>${xml(agentPathOf(nodePath, path))}</string>
\t\t<key>${MONEY_FOLDER_VARIABLE}</key>
\t\t<string>${xml(moneyFolder)}</string>
\t</dict>
\t<key>StartCalendarInterval</key>
\t<array>
${times}
\t</array>
\t<key>RunAtLoad</key>
\t<false/>
\t<key>StandardOutPath</key>
\t<string>${xml(log)}</string>
\t<key>StandardErrorPath</key>
\t<string>${xml(log)}</string>
</dict>
</plist>
`;
}

export type MoneyAgentDoors = { folder: string; uid: number; run: CommandRun };
export type MoneyAgentOutcome = { done: boolean; said: string[]; ran: string[] };

export function writeMoneyAgent(place: MoneyAgentPlace, doors: MoneyAgentDoors): string {
  const file = moneyAgentFileOf(doors.folder);
  mkdirSync(doors.folder, { recursive: true });
  writeFileSync(file, moneyAgentPlistOf(place));
  return file;
}

export function scheduleMoneyAgent(place: MoneyAgentPlace, doors: MoneyAgentDoors): MoneyAgentOutcome {
  if (!existsSync(join(place.moneyFolder, "lanes"))) return { done: false, said: [`No money crew at ${place.moneyFolder}. Run npm run money:setup first.`], ran: [] };
  const file = writeMoneyAgent(place, doors);
  const ran: string[] = [];
  const target = `gui/${doors.uid}`;
  // A schedule already loaded is stopped first, so the new plist is the one launchd uses.
  ran.push(`launchctl bootout ${target}/${MONEY_AGENT_LABEL}`);
  doors.run("launchctl", ["bootout", `${target}/${MONEY_AGENT_LABEL}`]);
  ran.push(`launchctl bootstrap ${target} ${file}`);
  const loaded = doors.run("launchctl", ["bootstrap", target, file]);
  return {
    done: loaded.ok,
    said: [loaded.ok ? `The crew runs weekdays at ${MONEY_RUN_HOURS.join(", ")} o'clock while the Mac is on the charger.` : `launchd didn't load it: ${loaded.output || "no reason given"}`],
    ran,
  };
}

export function unscheduleMoneyAgent(doors: MoneyAgentDoors): MoneyAgentOutcome {
  const file = moneyAgentFileOf(doors.folder);
  const ran = [`launchctl bootout gui/${doors.uid}/${MONEY_AGENT_LABEL}`];
  doors.run("launchctl", ["bootout", `gui/${doors.uid}/${MONEY_AGENT_LABEL}`]);
  if (!existsSync(file)) return { done: true, said: ["The crew's schedule is off; there was no plist to remove."], ran };
  ran.push(`osascript (move ${file} to the Trash)`);
  const trashed = doors.run("osascript", ["-e", `tell application "Finder" to delete POSIX file ${JSON.stringify(file)}`]);
  return { done: trashed.ok, said: [trashed.ok ? `The crew's schedule is off and ${file} is in the Trash.` : `The schedule is off, but ${file} didn't go to the Trash: ${trashed.output}`], ran };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const folderAt = args.indexOf("--folder");
  const folder = folderAt !== -1 && args[folderAt + 1] !== undefined ? resolve(args[folderAt + 1]) : launchAgentsFolderOf();
  if (process.getuid === undefined) {
    console.error("money:schedule sets up a macOS launchd agent; this isn't macOS.");
    process.exitCode = 1;
  } else {
    const doors = { folder, uid: process.getuid(), run: commandRun };
    const place = { repo: process.cwd(), nodePath: process.execPath, moneyFolder: moneyFolderFrom(), path: process.env.PATH };
    if (args.includes("--off")) {
      const outcome = unscheduleMoneyAgent(doors);
      for (const line of outcome.said) console.log(line);
      if (!outcome.done) process.exitCode = 1;
    } else if (args.includes("--write")) {
      const into = folderAt === -1 ? place.moneyFolder : folder;
      console.log(`Wrote ${writeMoneyAgent(place, { ...doors, folder: into })}. Not loaded.`);
    }
    else {
      const outcome = scheduleMoneyAgent(place, doors);
      for (const line of outcome.said) console.log(line);
      if (!outcome.done) process.exitCode = 1;
      else console.log("Turn it off with: npm run money:schedule -- --off");
    }
  }
}
