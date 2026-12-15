import { basename, isAbsolute, relative, resolve } from "node:path";

// The pop-up's one line: what a request does, in words a non-engineer reads at a glance.
// No commands, paths or flags here; the exact request stays behind "See details".

const KNOWN_FILES: Record<string, string> = {
  "PLAN.md": "your plan",
  "CLAUDE.md": "the project notes",
  "README.md": "the readme",
  "package.json": "the project's package list",
  "package-lock.json": "the project's package list",
  ".env": "a secrets file",
};

function stringIn(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function isInside(path: string, folder: string): boolean {
  const inside = relative(folder, resolve(folder, path));
  return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
}

/** "your plan", "a test file", "a code file outside this project". */
export function fileWordsOf(path: string, folder: string): string {
  const name = basename(path);
  const known = KNOWN_FILES[name] ?? (name.startsWith(".env") ? "a secrets file" : null);
  const kind =
    known ??
    (/\.(test|spec)\.[jt]sx?$/.test(name) || /(^|\/)(tests?|e2e)\//.test(path)
      ? "a test file"
      : /\.(css|scss)$/.test(name)
        ? "a style file"
        : /\.(html?)$/.test(name)
          ? "a web page file"
          : /\.([cm]?[jt]sx?|py|rb|go|rs|swift|sh)$/.test(name)
            ? "a code file"
            : /\.(md|txt)$/.test(name)
              ? "a notes file"
              : /\.(json|ya?ml|toml|ini|plist)$/.test(name)
                ? "a settings file"
                : /\.(png|jpe?g|gif|svg|webp)$/.test(name)
                  ? "an image"
                  : "a file");
  return isInside(path, folder) ? kind : `${kind} outside this project`;
}

/** Words after the command name that aren't flags: what rm or mv acts on. */
function targetsOf(words: string[]): string[] {
  return words.slice(1).filter((word) => !word.startsWith("-"));
}

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** git's own command, past options that come first: "git -C ../other push" is a push. */
function gitSubOf(words: string[]): string {
  for (let at = 1; at < words.length; at++) {
    const word = words[at]!;
    if (word === "-C" || word === "-c" || word === "--git-dir" || word === "--work-tree") at++;
    else if (!word.startsWith("-")) return word;
  }
  return "";
}

/** One piece of a shell command ("rm -rf old"), in plain words. */
function commandPieceOf(piece: string): string {
  const words = piece.trim().replace(/^(sudo|env\s+\S+=\S+)\s+/, "").split(/\s+/);
  const name = words[0] ?? "";
  const sub = name === "git" ? gitSubOf(words) : (words[1] ?? "");
  const rest = words.slice(1).join(" ");
  if (name === "rm" || name === "trash") {
    const targets = targetsOf(words);
    if (words.some((word) => /^-[a-zA-Z]*[rR]/.test(word) || word === "--recursive")) return targets.length > 1 ? `delete ${targets.length} folders` : "delete a folder";
    return `delete ${count(targets.length || 1, "file", "files")}`;
  }
  if (name === "git") {
    const git: Record<string, string> = {
      commit: "save a commit",
      push: "send code to GitHub",
      pull: "get the latest code from GitHub",
      fetch: "check GitHub for new code",
      status: "check what changed",
      diff: "look at what changed",
      log: "look at the code's history",
      show: "look at the code's history",
      add: "get changes ready to save",
      checkout: "switch to another version of the code",
      switch: "switch branches",
      branch: "look at or change branches",
      merge: "merge branches",
      rebase: "rewrite the code's history",
      reset: "undo saved changes",
      stash: "set changes aside",
      clone: "download a project",
      tag: "tag a version",
    };
    return git[sub] ?? "use git";
  }
  if (/^(npm|pnpm|yarn|bun|npx)$/.test(name)) {
    // Before the name checks below: "npm install vitest" installs, it doesn't run the tests.
    if (/^(install|i|add|ci)$/.test(sub)) return "install packages";
    if (/^(uninstall|remove|rm)$/.test(sub)) return "remove packages";
    if (/\b(test|vitest|jest|playwright)\b/.test(rest)) return "run the tests";
    if (/\b(tsc|typecheck|lint|eslint)\b/.test(rest)) return "check the code for mistakes";
    if (/\bbuild\b/.test(rest)) return "build the project";
    if (/\b(dev|start|serve|preview)\b/.test(rest)) return "start the app";
    return "run one of the project's scripts";
  }
  if (/^(vitest|jest|playwright|pytest)$/.test(name)) return "run the tests";
  if (/^(tsc|eslint|prettier)$/.test(name)) return "check the code for mistakes";
  if (name === "find") {
    if (words.includes("-delete")) return "delete the files it finds";
    if (words.some((word) => /^-(exec|execdir|ok|okdir)$/.test(word))) return "run a command on the files it finds";
    return "look through files";
  }
  if (/^(ls|cat|head|tail|less|grep|rg|wc|tree|file|stat|pwd|du)$/.test(name)) return "look through files";
  if (name === "sed") return words.some((word) => /^-[a-zA-Z]*i/.test(word) || word.startsWith("--in-place")) ? "change text in files" : "look through files";
  if (name === "mkdir") return "make a folder";
  if (name === "touch") return "make or update a file";
  if (name === "mv") return "move or rename files";
  if (name === "cp") return "copy files";
  if (name === "chmod" || name === "chown") return "change file permissions";
  if (/^(curl|wget)$/.test(name)) return "fetch something from the internet";
  if (/^(kill|pkill|killall)$/.test(name)) return "stop a running program";
  if (name === "open") return "open an app or page";
  if (/^(node|python3?|tsx|ts-node|deno|bash|sh|zsh)$/.test(name)) return "run a script";
  if (name === "gh") return sub === "pr" ? "work on a pull request on GitHub" : "use GitHub";
  if (/^(brew|pip3?)$/.test(name)) return "install software";
  if (name === "echo" || name === "printf") return "print some text";
  if (name === "cd") return "";
  return "run a command";
}

/** "run the tests and build the project", "delete 3 files, then 2 more steps". */
export function plainCommandOf(command: string): string {
  const pieces = command
    .split(/&&|\|\||;|\n|\|/)
    // sudo is dropped to name the command, so the words carry it instead.
    .map((piece) => (/^\s*sudo\s/.test(piece) ? `${commandPieceOf(piece)} as this Mac's admin` : commandPieceOf(piece)))
    .filter((words) => words !== "");
  const distinct = [...new Set(pieces)];
  if (distinct.length === 0) return "run a command";
  if (distinct.length === 1) return distinct[0];
  if (distinct.length === 2) return `${distinct[0]} and ${distinct[1]}`;
  return `${distinct[0]}, then ${distinct.length - 1} more steps`;
}

/** "open a page on example.com"; an address with no site (file://, a broken one) never reads as a page on nothing. */
function fetchWordsOf(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "file:") return "read a file on this computer";
    const host = parsed.hostname.replace(/^www\./, "");
    return host === "" ? "open a web page" : `open a page on ${host}`;
  } catch {
    return "open a web page";
  }
}

const NO_BIDI = /[‪-‮⁦-⁩‎‏]/g;

/** "Jig wants to read your plan": the request in plain words, for the pop-up. */
export function plainAskOf(display: string, tool: string, input: Record<string, unknown>, folder: string): string {
  const path = stringIn(input, "file_path") ?? stringIn(input, "notebook_path");
  const command = stringIn(input, "command");
  const url = stringIn(input, "url");
  const query = stringIn(input, "query");
  const what = (() => {
    if (tool === "Read" && path) return `read ${fileWordsOf(path, folder)}`;
    if (tool === "Write" && path) return `write ${fileWordsOf(path, folder)}`;
    if (/^(Edit|MultiEdit|NotebookEdit)$/.test(tool) && path) return `change ${fileWordsOf(path, folder)}`;
    if (tool === "Bash" && command) return plainCommandOf(command);
    if (tool === "Glob" || tool === "Grep") return "search the project's files";
    if (tool === "WebFetch" && url) return fetchWordsOf(url);
    if (tool === "WebSearch" && query) {
      // By whole letters, so the cut never splits an emoji in two.
      const letters = [...query.replace(NO_BIDI, "")];
      return `look up "${letters.length > 50 ? `${letters.slice(0, 49).join("")}…` : letters.join("")}" online`;
    }
    const connected = /^mcp__.+__([^_][\w-]*)$/.exec(tool);
    if (connected) return `use ${connected[1].replace(/[-_]+/g, " ")}`;
    return "use a tool";
  })();
  return `${display.replace(NO_BIDI, "")} wants to ${what}`;
}
