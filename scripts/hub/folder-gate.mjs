// A PreToolUse hook every crew session runs with (see folder-gate-settings.ts).
// Claude Code's path rules (Read(./**), Edit(./**)) never match under a home
// folder whose name ends in a dot, like this Mac's, so every read and edit in a
// house asked the owner's phone. This does that check itself: a file tool aimed
// inside the session's own folders is allowed; anything else gets no answer
// here and goes through the normal ask (the phone, or a skip when nobody's watching).
//
// Usage: node folder-gate.mjs <folder>... [--read <folder>...]
// Folders before --read may be read and changed; folders after it only read.
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PATH_KEYS = { Read: "file_path", Edit: "file_path", MultiEdit: "file_path", Write: "file_path", NotebookEdit: "notebook_path", Glob: "path", Grep: "path" };
const READ_ONLY_TOOLS = new Set(["Read", "Glob", "Grep"]);

/** The real path, even for a file that doesn't exist yet (its nearest existing folder is resolved). */
export function realOf(path) {
  let existing = resolve(path);
  const missing = [];
  while (!existsSync(existing)) {
    const up = dirname(existing);
    if (up === existing) break;
    missing.unshift(basename(existing));
    existing = up;
  }
  return resolve(existsSync(existing) ? realpathSync(existing) : existing, ...missing);
}

export function foldersOf(args) {
  const split = args.indexOf("--read");
  const write = split === -1 ? args : args.slice(0, split);
  const read = split === -1 ? [] : args.slice(split + 1);
  return { write: write.map(realOf), read: read.map(realOf) };
}

function inside(target, folder) {
  return target === folder || target.startsWith(folder + sep);
}

/** Whether this tool call stays inside the session's folders. Keys files (.env*) and git's insides always go to the owner. */
export function isInsideFolders(event, folders) {
  const key = PATH_KEYS[event.tool_name];
  if (key === undefined) return false;
  const given = event.tool_input?.[key];
  const base = typeof event.cwd === "string" ? event.cwd : process.cwd();
  const target = realOf(typeof given === "string" && given !== "" ? resolve(base, given) : base);
  if (basename(target).startsWith(".env")) return false;
  const readOnly = READ_ONLY_TOOLS.has(event.tool_name);
  if (!readOnly && target.split(sep).includes(".git")) return false;
  const allowed = readOnly ? [...folders.write, ...folders.read] : folders.write;
  return allowed.some((folder) => inside(target, folder));
}

export const ALLOW_ANSWER = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "Inside this session's own folder." } };

if (process.argv[1] && realOf(process.argv[1]) === realOf(fileURLToPath(import.meta.url))) {
  const folders = foldersOf(process.argv.slice(2));
  let raw = "";
  process.stdin.on("data", (chunk) => (raw += chunk));
  process.stdin.on("end", () => {
    try {
      if (isInsideFolders(JSON.parse(raw), folders)) process.stdout.write(JSON.stringify(ALLOW_ANSWER));
    } catch {
      // No answer: the normal ask decides.
    }
  });
}
