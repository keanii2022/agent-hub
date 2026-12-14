import { join } from "node:path";

/** The script the hook runs; plain .mjs so it starts fast on every file tool call. */
export const FOLDER_GATE_SCRIPT = join("scripts", "hub", "folder-gate.mjs");

function quoted(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/**
 * The `--settings` value that runs folder-gate.mjs before every file tool: the
 * session may read and change `folders`, and only read `readFolders`.
 */
export function folderGateSettingsOf(hubFolder: string, folders: readonly string[], readFolders: readonly string[] = []): string {
  const words = [process.execPath, join(hubFolder, FOLDER_GATE_SCRIPT), ...folders, ...(readFolders.length === 0 ? [] : ["--read", ...readFolders])];
  return JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: "Read|Edit|MultiEdit|Write|NotebookEdit|Glob|Grep", hooks: [{ type: "command", command: words.map(quoted).join(" ") }] }],
    },
  });
}
