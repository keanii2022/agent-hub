import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { fixWorktreeOf } from "../../scripts/hub/fix-report";
import { commandRun, liveFolderOf, pinLiveCopy } from "../../scripts/hub/hub-agent";
import { sessionFileOf, type ChatDesk, type ChatToLaunch } from "../../scripts/hub/talk-to-house";

// An invented hub repo with a pinned copy, for fix mode's tests (step 179).
// A "run" here is a sleeping process; a test ends it with what Hexx said.

export const NOON = new Date(2026, 11, 23, 12);
export const PNG = pngOf(4, 8);

function pngOf(width: number, height: number): Buffer {
  const header = Buffer.alloc(25);
  header.writeUInt32BE(13, 0);
  header.write("IHDR", 4, "latin1");
  header.writeUInt32BE(width, 8);
  header.writeUInt32BE(height, 12);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), header, deflateSync(Buffer.alloc(64))]);
}

export function inventedHub() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agent-hub-fix-mode-")));
  const repo = join(root, "agent-hub");
  const claudeHome = join(root, "claude-home");
  mkdirSync(join(repo, "data", "chats"), { recursive: true });
  mkdirSync(claudeHome);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (name: string, words: string, folder = repo) => writeFileSync(join(folder, name), words);
  const commit = (name: string, words: string, folder = repo) => {
    write(name, words, folder);
    execFileSync("git", ["add", name], { cwd: folder });
    execFileSync("git", ["commit", "--quiet", "-m", `change ${name}`], { cwd: folder });
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: folder, encoding: "utf8" }).trim();
  };
  git("init", "--quiet", "-b", "work");
  git("config", "user.name", "test");
  git("config", "user.email", "test@example.invalid");
  write(".gitignore", "data/\n.live/\n.claude/worktrees/\nnode_modules\n");
  git("add", ".gitignore");
  commit("ring.js", "red\n");
  const liveSha = commit("notes.txt", "notes\n");
  pinLiveCopy(repo, liveSha, liveFolderOf(repo), commandRun);
  const headSha = commit("later.txt", "built after the phone's version\n");

  const chatsFolder = join(repo, "data", "chats");
  const launched: ChatToLaunch[] = [];
  const sleepers: ChildProcess[] = [];
  let now = NOON;
  const launch = (chat: ChatToLaunch): number => {
    launched.push(chat);
    const sleeper = spawn("sleep", ["300"], { stdio: "ignore" });
    sleepers.push(sleeper);
    const at = chat.command.indexOf("--session-id");
    if (at !== -1) {
      const session = sessionFileOf(claudeHome, chat.folder, chat.command[at + 1]);
      mkdirSync(dirname(session), { recursive: true });
      writeFileSync(session, "{}\n");
    }
    return sleeper.pid as number;
  };
  const desk = (): ChatDesk => ({ street: [], houses: [], chatsFolder, claudeHome, environment: { PATH: process.env.PATH, HOME: root }, launch, now, notifier: null });

  return {
    root,
    repo,
    data: join(repo, "data"),
    chatsFolder,
    claudeHome,
    liveSha,
    headSha,
    hubFolder: join(liveFolderOf(repo), liveSha),
    git,
    write,
    commit,
    desk,
    launched,
    worktreeOf: (id: string) => fixWorktreeOf(repo, id),
    promptOf: (run: number) => launched[run].command.at(-1) as string,
    setNow: (time: Date) => {
      now = time;
    },
    /** Ends the newest run the way claude would: its closing words, then its end. */
    endRun: (closing: string, end: { exitCode?: number | null; stopped?: "timeout" | "owner" } = {}) => {
      const chat = launched.at(-1) as ChatToLaunch;
      writeFileSync(chat.streamFile, `${JSON.stringify({ type: "result", is_error: false, result: closing })}\n`);
      writeFileSync(chat.logFile, "");
      writeFileSync(chat.doneFile, JSON.stringify({ runId: chat.runId, exitCode: 0, ...end }));
      sleepers.at(-1)?.kill();
    },
    /** The run's process goes without a word, as when the Mac restarts. */
    loseRun: async () => {
      const sleeper = sleepers.at(-1) as ChildProcess;
      const gone = new Promise((done) => sleeper.once("exit", done));
      sleeper.kill();
      await gone;
    },
    runProcess: () => sleepers.at(-1) as ChildProcess,
    close: () => {
      for (const sleeper of sleepers) sleeper.kill();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export type InventedHub = ReturnType<typeof inventedHub>;
