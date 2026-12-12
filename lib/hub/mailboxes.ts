import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { looksLikeLetter, type MailLetter, type Mailbox } from "../village/mail";

// The letters live next to the hub's record, one file per house, never in the project's own folder.

const MAIL_FOLDER_NAME = "mail";
const LAST_ROUND_FILE = "last-round";
/** A round that died without clearing its mark stops showing the bots out after this long. */
const FETCHING_GOES_STALE_MS = 10 * 60 * 1000;
export const DAILY_ROUND_MS = 24 * 60 * 60 * 1000;

export function mailFolderOf(databasePath: string): string {
  return join(dirname(databasePath), MAIL_FOLDER_NAME);
}

function fileNameOf(project: string): string {
  return encodeURIComponent(project);
}

export function letterFileOf(folder: string, project: string): string {
  return join(folder, `${fileNameOf(project)}.json`);
}

function fetchingFileOf(folder: string, project: string): string {
  return join(folder, `${fileNameOf(project)}.fetching`);
}

export function readLetter(folder: string, project: string): MailLetter | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(letterFileOf(folder, project), "utf8"));
    return looksLikeLetter(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Written whole, then moved into place, so the widget never reads half a letter. */
export function writeLetter(folder: string, letter: MailLetter): void {
  mkdirSync(folder, { recursive: true });
  const file = letterFileOf(folder, letter.project);
  writeFileSync(`${file}.writing`, `${JSON.stringify(letter, null, 2)}\n`);
  renameSync(`${file}.writing`, file);
}

export function markFetching(folder: string, project: string, isFetching: boolean): void {
  const file = fetchingFileOf(folder, project);
  if (!isFetching) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, "");
}

function isFetching(folder: string, project: string, now: Date): boolean {
  try {
    return now.getTime() - statSync(fetchingFileOf(folder, project)).mtimeMs < FETCHING_GOES_STALE_MS;
  } catch {
    return false;
  }
}

export function readMailboxes(folder: string, projects: readonly string[], now: Date): Mailbox[] {
  return projects.map((project) => ({ project, letter: readLetter(folder, project), fetching: isFetching(folder, project, now) }));
}

/** True when a day has passed since the last daily round, and marks this one as started so the next refresh doesn't start another. */
export function claimDailyRound(folder: string, now: Date): boolean {
  const file = join(folder, LAST_ROUND_FILE);
  if (existsSync(file) && now.getTime() - statSync(file).mtimeMs < DAILY_ROUND_MS) return false;
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, now.toISOString());
  return true;
}
