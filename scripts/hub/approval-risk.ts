import { isAbsolute, relative, resolve } from "node:path";

// How much an approval card's Allow gives away (step 65, Sora 3): "read" only
// looks, "change" edits the house's own files, "risky" reaches past them (a
// push, a delete, a Write outside the house, any shell command that isn't plainly
// read-only). The card's look follows it; what Allow approves never changes.

export type ApprovalRisk = "read" | "change" | "risky";

const READ_ONLY_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead", "WebSearch"]);
const EDITING_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const READ_ONLY_COMMANDS = new Set(["ls", "cat", "head", "tail", "wc", "pwd", "echo", "grep", "rg", "find","which", "file", "stat", "du", "df", "tree", "date", "whoami", "sort", "uniq", "diff", "cut"]);
const READ_ONLY_GIT = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "describe"]);
// Redirects and substitutions can write or run anything, whatever the command's first word.
const SHELL_TRICKS = /[>`]|\$\(|<\(/;
const COMMAND_BREAKS = /&&|\|\||[;|\n&]/;

function stringIn(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

// Flags that make a looking command write a file or run another program.
const WRITES_ANYWAY: Record<string, RegExp> = {
  sort: /\s(?:-[A-Za-z]*o|--output|--compress-program)/,
  tree: /\s(?:-o|--output)/,
  file: /\s(?:-[A-Za-z]*C|--compile)/,
  rg: /\s--(?:pre|hostname-bin)\b/,
  find: /\s-(?:delete|exec|execdir|ok|fprint|fls)/,
  git: /\s--(?:output|ext-diff)\b/,
};
// Keys and passwords: looking at one hands it to the agent, so it is never "only looks".
const SECRET_PLACE =
  /(?:^|[/\s"'=])(?:\.env(?:\.(?!example\b)[\w.-]*)?|\.ssh|\.aws|\.gnupg|\.netrc|\.npmrc|id_(?:rsa|ed25519|ecdsa)[\w.-]*|[\w.-]*\.(?:pem|key|p12|keychain(?:-db)?)|credentials(?:\.json)?)(?=$|[/\s"'])/i;

export function looksAtSecrets(words: string): boolean {
  return SECRET_PLACE.test(words);
}

/** Whether every command in the line only looks: no redirect, no substitution, no keys, and each one on the read-only list. */
export function isReadOnlyCommand(command: string): boolean {
  if (SHELL_TRICKS.test(command) || looksAtSecrets(command)) return false;
  const parts = command.split(COMMAND_BREAKS).map((part) => part.trim()).filter((part) => part !== "");
  return parts.length > 0 && parts.every((part) => {
    const [name, sub] = part.split(/\s+/);
    if (WRITES_ANYWAY[name]?.test(part)) return false;
    if (name === "git") return READ_ONLY_GIT.has(sub ?? "");
    // uniq's second file name is where it writes.
    if (name === "uniq") return part.split(/\s+/).slice(1).filter((word) => !word.startsWith("-")).length < 2;
    return READ_ONLY_COMMANDS.has(name);
  });
}

function isInside(path: string, folder: string): boolean {
  const inside = relative(folder, resolve(folder, path));
  return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
}

export function approvalRiskOf(tool: string, input: Record<string, unknown>, folder: string): ApprovalRisk {
  if (/delete|remove/i.test(tool)) return "risky";
  if (tool === "Bash") {
    const command = stringIn(input, "command");
    return command !== null && isReadOnlyCommand(command) ? "read" : "risky";
  }
  if (EDITING_TOOLS.has(tool)) {
    const path = stringIn(input, "file_path") ?? stringIn(input, "notebook_path");
    return path !== null && isInside(path, folder) ? "change" : "risky";
  }
  if (!READ_ONLY_TOOLS.has(tool)) return "change";
  return ["file_path", "path", "glob"].some((key) => looksAtSecrets(stringIn(input, key) ?? "")) ? "risky" : "read";
}
