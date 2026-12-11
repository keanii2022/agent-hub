import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { houseListOf } from "../../../lib/hub/street-file";
import type { ChatDesk, ChatToLaunch } from "../../../scripts/hub/talk-to-house";
import { writeInventedCrew } from "../crew-fixture";

// Step 63's break tests: a desk whose launcher never starts anything. It keeps
// every launch and hands back whatever pid the test says, so "a reply is running"
// is just a live pid (this very process) and "it ended" is a done note.

const made: string[] = [];

export function breakFolder(name = "agent-hub-break-"): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), name)));
  made.push(folder);
  return folder;
}

export function cleanBreakFolders(): void {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export type BreakPlace = {
  desk: ChatDesk;
  root: string;
  folders: Record<string, string>;
  launches: ChatToLaunch[];
  /** The pid the next launch hands back; this process (alive) by default. */
  nextPid: { value: number };
};

export function breakPlace(projects: string[] = ["kite-shop"], { chatsFolderName = "chats" }: { chatsFolderName?: string } = {}): BreakPlace {
  const root = breakFolder();
  const claudeHome = join(root, "claude-home");
  writeInventedCrew(claudeHome);
  const folders: Record<string, string> = {};
  for (const [at, project] of projects.entries()) {
    // Each house in its own parent, so two names that differ only in case can both exist.
    folders[project] = join(root, `p${at}`, project);
    mkdirSync(folders[project], { recursive: true });
  }
  const street = projects.map((project) => ({ project, folder: folders[project] }));
  const launches: ChatToLaunch[] = [];
  const nextPid = { value: process.pid };
  return {
    root,
    folders,
    launches,
    nextPid,
    desk: {
      street,
      houses: houseListOf(street),
      chatsFolder: join(root, "data", chatsFolderName),
      claudeHome,
      environment: { HOME: root, CLAUDE_CONFIG_DIR: claudeHome, PATH: "/usr/bin:/bin" },
      launch: (chat) => {
        launches.push(chat);
        return nextPid.value;
      },
      now: new Date("2026-12-11T09:00:00Z"),
      notifier: null,
    },
  };
}

export function chatNote(place: BreakPlace, project: string, kind: "started" | "done" | "stream" | "status" | "pinned"): string {
  const name = encodeURIComponent(project);
  const file = { started: `${name}.started.json`, done: `${name}.done.json`, stream: `${name}.stream.jsonl`, status: `${name}.status.json`, pinned: `${name}.pinned.json` }[kind];
  return join(place.desk.chatsFolder, file);
}

/** Writes the end of whatever reply started last in the house, as the carrier would. */
export function endReply(place: BreakPlace, project: string, exitCode = 0): void {
  const started = JSON.parse(readFileSync(chatNote(place, project, "started"), "utf8")) as { runId: string };
  writeFileSync(chatNote(place, project, "done"), JSON.stringify({ runId: started.runId, exitCode }));
}

/** The word after `flag` in a launched command. */
export function argAfter(command: readonly string[], flag: string): string | undefined {
  const at = command.indexOf(flag);
  return at < 0 ? undefined : command[at + 1];
}
