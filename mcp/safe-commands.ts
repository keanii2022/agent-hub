import { homedir } from "node:os";
import { resolve, sep } from "node:path";
import { realOf } from "../scripts/hub/folder-gate.mjs";

// Shell commands a house chat may run without a yes, even when nobody is
// watching: looking around, running tests and builds, moving files inside its
// own folders, and committing or pushing a parallel/ branch. Claude Code's own
// Bash(...) rules don't hold here: under this Mac's dot-ended home folder it
// still asked for listed commands, so a whole night of clock runs got skipped.
// Anything not plainly on this list still goes to the owner (or is skipped).

export type OwnFolders = { write: string[]; read: string[] };

const READ_ONLY = new Set([
  "ls", "cat", "head", "tail", "wc", "grep", "rg", "sort", "uniq", "cut", "tr", "echo", "printf", "pwd", "true", "which",
  "diff", "file", "stat", "du", "basename", "dirname", "date", "jq", "column", "nl", "lsof", "tree",
]);
const MOVES = new Set(["mkdir", "mv", "cp", "touch", "trash"]);
const GIT_LOOKS = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "merge-base", "remote", "fetch", "describe", "shortlog", "blame"]);
const GIT_BRANCH_WORK = new Set(["add", "commit", "switch", "checkout", "merge", "worktree", "stash"]);
const QUIET_REDIRECTS = /\s*(?:2>&1|&>\s*\/dev\/null|[12]?>\s*\/dev\/null)/g;

/** The commands in a line, split at |, ||, &&, ; and newlines that sit outside quotes. */
function segmentsOf(command: string): string[] {
  const segments: string[] = [];
  let segment = "";
  let quote: string | null = null;
  for (let at = 0; at < command.length; at++) {
    const letter = command[at]!;
    if (quote !== null) {
      if (letter === quote) quote = null;
    } else if (letter === "'" || letter === '"') quote = letter;
    else if (letter === "|" || letter === ";" || letter === "\n" || (letter === "&" && command[at + 1] === "&")) {
      segments.push(segment);
      segment = "";
      if ((letter === "|" || letter === "&") && command[at + 1] === letter) at++;
      continue;
    }
    segment += letter;
  }
  segments.push(segment);
  return segments;
}

/** Splits on spaces outside quotes and drops the quotes. Null when quoting is unbalanced. */
function wordsOf(segment: string): string[] | null {
  const words: string[] = [];
  let word = "";
  let quote: string | null = null;
  let started = false;
  for (const [at, letter] of [...segment].entries()) {
    // A variable or command expanding could point anywhere, so it's never plainly safe. Single quotes keep "$" literal.
    if (letter === "$" && quote !== "'" && /[A-Za-z_{(]/.test(segment[at + 1] ?? "")) return null;
    if (quote !== null) {
      if (letter === quote) quote = null;
      else word += letter;
    } else if (letter === "'" || letter === '"') {
      quote = letter;
      started = true;
    } else if (/\s/.test(letter)) {
      if (started || word !== "") words.push(word);
      word = "";
      started = false;
    } else word += letter;
  }
  if (quote !== null) return null;
  if (started || word !== "") words.push(word);
  return words;
}

function inside(target: string, folders: string[]): boolean {
  const real = realOf(target);
  return folders.some((folder) => {
    const own = realOf(folder);
    return real === own || real.startsWith(own + sep);
  });
}

function pathOf(word: string, cwd: string): string {
  return word === "~" || word.startsWith("~/") ? resolve(homedir(), word.slice(2)) : resolve(cwd, word);
}

/** A word that reaches outside the folders: an absolute or home path, or one climbing out with "..". Keys files never count as safe. */
function reachesOut(word: string, cwd: string, folders: string[]): boolean {
  if (word.split("/").some((part) => part.startsWith(".env"))) return true;
  const looksLikePath = word.startsWith("/") || word.startsWith("~") || word.includes("..");
  return looksLikePath && !inside(pathOf(word, cwd), folders);
}

function argsStayInside(args: string[], cwd: string, folders: string[]): boolean {
  return args.every((word) => word.startsWith("-") || !reachesOut(word, cwd, folders));
}

function isSafeGit(args: string[], cwd: string, folders: OwnFolders): boolean {
  const [sub, ...rest] = args;
  if (sub === undefined || !argsStayInside(rest, cwd, [...folders.write, ...folders.read])) return false;
  if (GIT_LOOKS.has(sub)) return sub !== "remote" || rest.every((word) => word === "-v");
  if (sub === "branch") return !rest.some((word) => /^-(d|D|m|M|-delete|-move|f|-force)$/.test(word));
  if (sub === "commit") return !rest.includes("--amend");
  if (sub === "stash") return rest[0] === "list" || rest[0] === undefined || rest[0] === "push";
  if (GIT_BRANCH_WORK.has(sub)) return true;
  // Pushing the run's own parallel/ branch, the way /parallel does after each wave. Never main, never forced.
  if (sub === "push") {
    const plain = rest.filter((word) => word !== "-u" && word !== "--set-upstream");
    return plain.length === 2 && plain[0] === "origin" && /^parallel\/[\w./-]+$/.test(plain[1]!) && !plain[1]!.includes("..");
  }
  return false;
}

function isSafeNode(args: string[], cwd: string, folders: string[]): boolean {
  if (args.some((word) => /^(-e|-p|--eval|--print|-)$/.test(word) || word.startsWith("--eval=") || word.startsWith("--input-type"))) return false;
  return args.length > 0 && argsStayInside(args, cwd, folders);
}

function isSafePython(args: string[], cwd: string, folders: string[]): boolean {
  if (args.some((word) => word === "-c" || word === "-")) return false;
  const moduleAt = args.indexOf("-m");
  if (moduleAt !== -1) return ["unittest", "pytest"].includes(args[moduleAt + 1] ?? "") && argsStayInside(args, cwd, folders);
  return args.length > 0 && argsStayInside(args, cwd, folders);
}

function isSafeSegment(words: string[], cwd: string, folders: OwnFolders): boolean {
  const [command, ...args] = words;
  if (command === undefined) return true;
  const readable = [...folders.write, ...folders.read];
  if (/^\w+=/.test(command)) return false;
  if (READ_ONLY.has(command)) return argsStayInside(args, cwd, readable);
  if (command === "find") return !args.some((word) => /^-(exec|execdir|ok|okdir|delete|fprint|fprintf|fls)$/.test(word)) && argsStayInside(args, cwd, readable);
  if (command === "sed") return args.includes("-n") && !args.some((word) => word.startsWith("-i")) && args.every((word) => word.startsWith("-") || /^[\d,$]+p$/.test(word) || !reachesOut(word, cwd, readable)) && args.filter((word) => !word.startsWith("-")).some((word) => /^[\d,$]+p$/.test(word));
  if (MOVES.has(command)) return args.length > 0 && args.every((word) => word.startsWith("-") || inside(pathOf(word, cwd), folders.write));
  if (command === "git") return isSafeGit(args, cwd, folders);
  if (command === "npm") return (args[0] === "test" || args[0] === "run" || args[0] === "t") && argsStayInside(args, cwd, readable);
  if (command === "npx") return ["vitest", "tsc", "playwright", "eslint", "prettier"].includes(args[0] ?? "") && argsStayInside(args, cwd, readable);
  if (command === "node") return isSafeNode(args, cwd, readable);
  if (command === "python3" || command === "python") return isSafePython(args, cwd, readable);
  if (command === "pytest") return argsStayInside(args, cwd, readable);
  return false;
}

/** Whether a Bash command is plainly safe to run inside these folders without asking. */
export function isSafeCommand(command: string, folders: OwnFolders, cwd: string = process.cwd()): boolean {
  if (command.trim() === "" || command.length > 2000) return false;
  const quieted = command.replace(QUIET_REDIRECTS, " ");
  // Writing through the shell, running a command inside another, or backgrounding stays the owner's call.
  if (/[`>]|\$\(|<\(|<<|(^|[^&])&($|[^&])/.test(quieted)) return false;
  let here = cwd;
  for (const segment of segmentsOf(quieted)) {
    const words = wordsOf(segment.trim());
    if (words === null) return false;
    if (words[0] === "cd") {
      const target = pathOf(words[1] ?? "~", here);
      if (words.length > 2 || !inside(target, [...folders.write, ...folders.read])) return false;
      here = target;
      continue;
    }
    if (!isSafeSegment(words, here, folders)) return false;
  }
  return true;
}
