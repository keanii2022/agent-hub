import { join } from "node:path";

/** The script the hook runs; plain .mjs so it starts fast on every file tool call. */
export const FOLDER_GATE_SCRIPT = join("scripts", "hub", "folder-gate.mjs");

function quoted(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/** The script that holds a run to one terminal command. */
export const COMMAND_GATE_SCRIPT = join("scripts", "hub", "command-gate.mjs");

/**
 * The `--settings` value that runs folder-gate.mjs before every file tool: the
 * session may read and change `folders`, and only read `readFolders`. With
 * `onlyCommand`, that is the one terminal command it can run, whatever the
 * owner's own settings allow.
 */
export function folderGateSettingsOf(hubFolder: string, folders: readonly string[], readFolders: readonly string[] = [], onlyCommand?: string): string {
  const words = [process.execPath, join(hubFolder, FOLDER_GATE_SCRIPT), ...folders, ...(readFolders.length === 0 ? [] : ["--read", ...readFolders])];
  const gate = (matcher: string, parts: readonly string[]) => ({ matcher, hooks: [{ type: "command", command: parts.map(quoted).join(" ") }] });
  return JSON.stringify({
    hooks: {
      PreToolUse: [
        gate("Read|Edit|MultiEdit|Write|NotebookEdit|Glob|Grep", words),
        ...(onlyCommand === undefined ? [] : [gate("Bash", [process.execPath, join(hubFolder, COMMAND_GATE_SCRIPT), onlyCommand])]),
      ],
    },
  });
}
