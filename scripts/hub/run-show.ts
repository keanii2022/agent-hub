import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { houseNotePath } from "./house-notes";

// Step 104: what the house's last run built, for the phone. The newest picture
// a run saved in docs/screenshots/runs/ (the house's own folder or one of its
// worktrees, since an unattended round builds there), and the run's own last
// words from the end of its stream.

const PICTURE_KINDS: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
/** A run's last words are the stream's final line; reading only the end keeps a long run's stream cheap. */
const STREAM_TAIL_BYTES = 256 * 1024;
const WORDS_MOST = 1200;
const PICTURE_MOST_BYTES = 6 * 1024 * 1024;

export type RunShow = {
  picture: string | null;
  pictureName: string | null;
  pictureAt: string | null;
  words: string | null;
  wordsAt: string | null;
};

function picturesIn(folder: string): { path: string; name: string; at: number }[] {
  const runs = join(folder, "docs", "screenshots", "runs");
  if (!existsSync(runs)) return [];
  return readdirSync(runs)
    .filter((name) => PICTURE_KINDS[name.split(".").pop()?.toLowerCase() ?? ""] !== undefined)
    .map((name) => {
      const path = join(runs, name);
      return { path, name, at: statSync(path).mtimeMs };
    });
}

/** The newest run picture in `folder` or any of its worktrees, or null. */
export function newestRunPictureOf(folder: string): { path: string; name: string; at: number } | null {
  if (folder === "" || !existsSync(folder)) return null;
  const worktrees = join(folder, ".claude", "worktrees");
  const places = [folder, ...(existsSync(worktrees) ? readdirSync(worktrees).map((name) => join(worktrees, name)) : [])];
  const all = places.flatMap((place) => {
    try {
      return picturesIn(place);
    } catch {
      return [];
    }
  });
  return all.reduce<(typeof all)[number] | null>((newest, each) => (newest === null || each.at > newest.at ? each : newest), null);
}

function tailOf(path: string): string {
  const size = statSync(path).size;
  const from = Math.max(0, size - STREAM_TAIL_BYTES);
  const handle = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(size - from);
    readSync(handle, bytes, 0, bytes.length, from);
    return bytes.toString("utf8");
  } finally {
    closeSync(handle);
  }
}

/** The last run's closing words for `project`: its chat or its improvement round, whichever ended last. */
export function lastRunWordsOf(chatsFolder: string, project: string): { words: string; at: number } | null {
  const streams = [houseNotePath(chatsFolder, project, ".stream.jsonl"), houseNotePath(chatsFolder, project, ".round.stream.jsonl")]
    .filter((path) => existsSync(path))
    .map((path) => ({ path, at: statSync(path).mtimeMs }))
    .sort((one, other) => other.at - one.at);
  for (const { path, at } of streams) {
    const lines = tailOf(path).split("\n").reverse();
    for (const line of lines) {
      if (!line.includes('"type":"result"')) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; result?: unknown };
        if (entry.type === "result" && typeof entry.result === "string" && entry.result.trim() !== "") {
          // The phone shows plain text, so markdown's bold and code marks would show as stray symbols.
          const words = entry.result.trim().replace(/\*\*|`/g, "");
          return { words: words.length > WORDS_MOST ? `${words.slice(0, WORDS_MOST).trimEnd()}…` : words, at };
        }
      } catch {
        // The tail's first line can be cut mid-way; skip it.
      }
    }
  }
  return null;
}

export function runShowOf(chatsFolder: string, project: string, folder: string): RunShow {
  const picture = newestRunPictureOf(folder);
  const said = lastRunWordsOf(chatsFolder, project);
  let shown: string | null = null;
  if (picture !== null && statSync(picture.path).size <= PICTURE_MOST_BYTES) {
    const kind = PICTURE_KINDS[picture.name.split(".").pop()?.toLowerCase() ?? ""];
    shown = `data:${kind};base64,${readFileSync(picture.path).toString("base64")}`;
  }
  return {
    picture: shown,
    pictureName: shown === null ? null : (picture?.name ?? null),
    pictureAt: shown === null || picture === null ? null : new Date(picture.at).toISOString(),
    words: said?.words ?? null,
    wordsAt: said === null ? null : new Date(said.at).toISOString(),
  };
}
