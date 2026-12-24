// The phone hub as a launchd agent (step 74): launchd starts it at login and
// again whenever it dies, on loopback behind `tailscale serve`, with the
// dev server preview. Written by `npm run hub:install`, never by the hub itself.
//
// launchd runs a pinned copy of one commit (<repo>/.live/<sha>, reached
// through the `current` link), never the working folder: a crash restart must
// not pick up whatever half-built branch is checked out. The copy's data/,
// private/ and node_modules/ are links back to the repo, so there is one record.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { liveFixMissingFrom } from "../../lib/hub/fix-chats";
import { PHONE_HOST, PHONE_PORT, servedNameRefusal } from "./phone-api";
import { PREVIEW_PORT } from "./phone-preview";

export const HUB_AGENT_LABEL = "local.agent-hub.phone";
export const HUB_AGENT_LOG = join("data", "phone-hub.log");
export const HUB_AGENT_LOG_CAP_BYTES = 5 * 1024 * 1024;
export const HUB_AGENT_LOGS_KEPT = 3;
/** Pinned copies kept besides the current one, to switch back to. */
export const OLDER_COPIES_KEPT = 2;
/** What a pinned copy links back to the repo instead of carrying its own. */
export const SHARED_WITH_REPO = ["node_modules", "data", "private"] as const;

export function liveFolderOf(repo: string): string {
  return join(repo, ".live");
}

export function currentLiveOf(live: string): string {
  return join(live, "current");
}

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

function isThere(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export type PinnedCopy = { sha: string; folder: string };

/**
 * Copies `ref` of `repo` (committed files only) to `<live>/<sha>`, links the
 * shared folders back to the repo, and points `<live>/current` at it. Throws
 * with git's or tar's own words when a step fails.
 */
export function pinLiveCopy(repo: string, ref: string, live: string, run: CommandRun = commandRun): PinnedCopy {
  const resolved = run("git", ["-C", repo, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const sha = resolved.output.trim();
  if (!resolved.ok || !/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${ref} isn't a commit in ${repo}.`);
  mkdirSync(live, { recursive: true });
  const folder = join(live, sha);
  if (existsSync(folder)) {
    // Pruning keeps the newest copies by folder time, so a re-pinned copy counts as new again.
    const now = new Date();
    utimesSync(folder, now, now);
  } else {
    // Built beside the real name and renamed at the end, so a cut-off copy is never taken as whole.
    const partial = `${folder}.partial`;
    const archive = `${folder}.tar`;
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial);
    try {
      const archived = run("git", ["-C", repo, "archive", "--format=tar", "-o", archive, sha]);
      if (!archived.ok) throw new Error(`git archive of ${sha} failed: ${archived.output}`);
      const unpacked = run("tar", ["-xf", archive, "-C", partial]);
      if (!unpacked.ok) throw new Error(`Unpacking ${sha} failed: ${unpacked.output}`);
      renameSync(partial, folder);
    } finally {
      rmSync(archive, { force: true });
      rmSync(partial, { recursive: true, force: true });
    }
  }
  for (const name of SHARED_WITH_REPO) {
    const link = join(folder, name);
    if (!isThere(link)) symlinkSync(join(repo, name), link);
  }
  // The copy launchd still runs until bootout, and the one to roll back to: never pruned in this pin.
  const wasCurrent = isThere(currentLiveOf(live)) ? readlinkSync(currentLiveOf(live)) : null;
  // A new link renamed over the old one, so `current` is never missing, even for a moment.
  const next = `${currentLiveOf(live)}.next`;
  rmSync(next, { force: true });
  symlinkSync(sha, next);
  renameSync(next, currentLiveOf(live));
  pruneLiveCopies(live, sha, OLDER_COPIES_KEPT, wasCurrent);
  return { sha, folder };
}

/** Removes all but the current copy, `alsoKept`, and the newest `kept` others. Each is a copy of a commit git still has. */
export function pruneLiveCopies(live: string, currentSha: string, kept: number = OLDER_COPIES_KEPT, alsoKept: string | null = null): string[] {
  const older = readdirSync(live)
    .filter((name) => /^[0-9a-f]{40}$/.test(name) && name !== currentSha && name !== alsoKept)
    .map((name) => ({ name, madeMs: lstatSync(join(live, name)).mtimeMs }))
    .sort((a, b) => b.madeMs - a.madeMs);
  const removed = older.slice(kept).map(({ name }) => name);
  for (const name of removed) rmSync(join(live, name), { recursive: true, force: true });
  return removed;
}

function shellQuoted(words: string): string {
  return `'${words.replace(/'/g, `'\\''`)}'`;
}

/**
 * The sh script launchd runs around the hub: the log rolls to .1 (.1 to .2
 * and so on, keeping `kept`) whenever it is over `capBytes`, on start and
 * after each line the hub writes, so a hub that stays up for weeks stays near
 * the cap. Whole lines only, so a record is never split across two files.
 * The hub's command follows as "$@" and replaces the shell, so launchd's
 * signals still reach it; its output goes through a fifo to a background
 * roller that drains until the hub closes it.
 */
export function logRollScriptOf(log: string, capBytes: number = HUB_AGENT_LOG_CAP_BYTES, kept: number = HUB_AGENT_LOGS_KEPT): string {
  return [
    `log=${shellQuoted(log)}`,
    `roll() {`,
    `  n=${kept}`,
    `  while [ "$n" -gt 1 ]; do`,
    `    if [ -f "$log.$((n - 1))" ]; then mv -f "$log.$((n - 1))" "$log.$n"; fi`,
    `    n=$((n - 1))`,
    `  done`,
    `  mv -f "$log" "$log.1"`,
    `  : >>"$log"`,
    `}`,
    `if [ -f "$log" ] && [ $(wc -c < "$log") -gt ${capBytes} ]; then roll; fi`,
    `: >>"$log"`,
    `pipe=$(mktemp -d 2>/dev/null) && mkfifo "$pipe/out" 2>/dev/null || { exec >>"$log" 2>&1; exec "$@"; }`,
    // TERM is ignored so the roller keeps draining while the hub shuts down; it ends when the hub closes the fifo.
    // LC_ALL=C makes ${#line} count bytes, not characters.
    `{`,
    `  trap '' TERM HUP INT`,
    `  rm -rf "$pipe"`,
    `  LC_ALL=C`,
    `  size=$(wc -c < "$log")`,
    `  while :; do`,
    `    if IFS= read -r line; then printf '%s\\n' "$line" >>"$log"; size=$((size + \${#line} + 1))`,
    `    elif [ -n "$line" ]; then printf '%s' "$line" >>"$log"; size=$((size + \${#line}))`,
    `    else break; fi`,
    `    if [ "$size" -gt ${capBytes} ]; then roll; size=0; fi`,
    `  done`,
    `} <"$pipe/out" &`,
    `exec >"$pipe/out" 2>&1`,
    `exec "$@"`,
  ].join("\n");
}

function xml(words: string): string {
  return words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export type HubAgentPlace = { repo: string; nodePath: string; servedName: string; path?: string; notifier?: string; previewPort?: number; ref?: string; live?: string };

/** `repo` is where data/ and the log live; `pinned` is the code launchd runs. */
export function hubAgentPlistOf({ repo, nodePath, servedName, path, notifier, previewPort, live = liveFolderOf(repo) }: HubAgentPlace, pinned: string): string {
  const strings = (list: readonly string[]) => list.map((each) => `\t\t<string>${xml(each)}</string>`).join("\n");
  const environment: [string, string][] = [["PATH", agentPathOf(nodePath, path)], ["HUB_ENV_FILE", join(repo, ".env")], ...(notifier === undefined ? [] : [["HUB_NOTIFIER", notifier] as [string, string]])];
  const log = join(repo, HUB_AGENT_LOG);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>${HUB_AGENT_LABEL}</string>
\t<key>ProgramArguments</key>
\t<array>
${strings(["/bin/sh", "-c", logRollScriptOf(log), "phone-hub", ...hubAgentArgsOf(pinned, nodePath, servedName, previewPort)])}
\t</array>
\t<key>WorkingDirectory</key>
\t<string>${xml(currentLiveOf(live))}</string>
\t<key>EnvironmentVariables</key>
\t<dict>
${environment.map(([name, value]) => `\t\t<key>${name}</key>\n\t\t<string>${xml(value)}</string>`).join("\n")}
\t</dict>
\t<key>RunAtLoad</key>
\t<true/>
\t<key>KeepAlive</key>
\t<true/>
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
  mkdirSync(join(place.repo, "data"), { recursive: true });
  const live = place.live ?? liveFolderOf(place.repo);
  const ref = place.ref ?? "HEAD";
  const missing = liveFixMissingFrom(join(place.repo, "data"), (commit) => doors.run("git", ["-C", place.repo, "merge-base", "--is-ancestor", commit, ref]).ok);
  if (missing !== null) {
    return { done: false, said: [`Your phone runs a fix that isn't in what you're installing ("${missing.text.replace(/\s+/g, " ").slice(0, 80)}"), so installing now would undo it. Bring it in with "git merge ${missing.commit?.slice(0, 12)}", then install again.`], ran: [] };
  }
  let pinned: PinnedCopy;
  try {
    pinned = pinLiveCopy(place.repo, ref, live);
  } catch (problem) {
    return { done: false, said: [`Couldn't pin ${ref} for the hub: ${problem instanceof Error ? problem.message : String(problem)}`], ran: [] };
  }
  mkdirSync(doors.folder, { recursive: true });
  writeFileSync(file, hubAgentPlistOf({ ...place, servedName, live }, pinned.folder));
  const ran: string[] = [];
  // A hub the agent already runs is stopped first, so the new plist is the one launchd loads.
  runAndNote(doors, ran, "launchctl", ["bootout", `gui/${doors.uid}/${HUB_AGENT_LABEL}`]);
  // bootout returns before launchd finishes unloading, so an immediate bootstrap can fail (exit 5); retry briefly.
  let loaded = runAndNote(doors, ran, "launchctl", ["bootstrap", `gui/${doors.uid}`, file]);
  for (let tries = 1; !loaded.ok && tries < 6; tries += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    loaded = doors.run("launchctl", ["bootstrap", `gui/${doors.uid}`, file]);
  }
  const said = [`Pinned ${pinned.sha.slice(0, 7)} at ${pinned.folder}, now ${currentLiveOf(live)}.`, `Wrote ${file}: the hub on 127.0.0.1 for https://${servedName}, preview on 127.0.0.1:${previewPort}, log in ${join(place.repo, HUB_AGENT_LOG)}.`];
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
