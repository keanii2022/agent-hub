import { isAbsolute, relative, resolve } from "node:path";

// How much an approval card's Allow gives away (step 65, Sora 3): "read" only
// looks, "change" edits the house's own files, "risky" reaches past them (a
// push, a delete, a Write outside the house, any shell command that isn't plainly
// read-only). The card's look follows it; what Allow approves never changes.

export type ApprovalRisk = "read" | "change" | "risky";

const READ_ONLY_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead", "WebSearch"]);
const EDITING_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const READ_ONLY_COMMANDS = new Set(["ls", "cat", "head", "tail", "wc", "pwd", "echo", "grep", "rg", "which", "file", "stat", "du", "df", "tree", "date", "whoami", "sort", "uniq", "diff", "cut"]);
const READ_ONLY_GIT = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "describe"]);
// Redirects and substitutions can write or run anything, whatever the command's first word.
const SHELL_TRICKS = /[>`]|\$\(|<\(/;
const COMMAND_BREAKS = /&&|\|\||[;|\n&]/;

function stringIn(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Whether every command in the line only looks: no redirect, no substitution, and each one on the read-only list. */
export function isReadOnlyCommand(command: string): boolean {
  if (SHELL_TRICKS.test(command)) return false;
  const parts = command.split(COMMAND_BREAKS).map((part) => part.trim()).filter((part) => part !== "");
  return parts.length > 0 && parts.every((part) => {
    const [name, sub] = part.split(/\s+/);
    if (name === "git") return READ_ONLY_GIT.has(sub ?? "");
    if (name === "find") return !/\s-(?:delete|exec|execdir|ok|fprint)/.test(part);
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
  return READ_ONLY_TOOLS.has(tool) ? "read" : "change";
}
