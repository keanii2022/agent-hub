import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isSignedOutResult, saysSignedOut, SIGNED_OUT_WORDS } from "../../lib/hub/signed-out";
import { claudeSaysSignedIn, crewRunPausedWords, noteLoginOf, ownRunPausedWords, shouldTellSignedOut, SIGNED_OUT_RETRY_MS, signedOutNow, signedOutPause } from "../../scripts/hub/claude-login";
import { writeFakeHub } from "./phone-fixture";

const TIME_LIMIT = "Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs";
const NOW = new Date("2026-12-26T10:00:00Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const folders: string[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "claude-login-"));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const resultLine = (isError: boolean, result: string) => JSON.stringify({ type: "result", subtype: "success", is_error: isError, result });
const ended = (dataFolder: string, minutes: number, outcome: string, error?: string) =>
  appendFileSync(join(dataFolder, "hub-log.jsonl"), `${JSON.stringify({ at: minutesAgo(minutes).toISOString(), kind: "run_finished", project: "kite-shop", job: "chat", outcome, ...(error && { error }) })}\n`);

describe("a run Keani taps for", () => {
  it("can start when nothing says Claude is signed out or resting", () => {
    const chats = join(temporaryFolder(), "chats");
    expect(ownRunPausedWords(chats, NOW)).toBeNull();
    expect(crewRunPausedWords(chats, NOW)).toBeNull();
  });
});

describe("recognizing a run that failed because Claude is signed out", () => {
  it.each([
    TIME_LIMIT,
    "Failed to authenticate: OAuth token revoked. Log in again.",
    "Failed to authenticate: OAuth session expired and could not be refreshed",
    "Failed to authenticate: your claude.ai login expired.",
    "Not logged in · Please run /login",
    "Login expired · Please run /login",
  ])("knows: %s", (words) => {
    expect(saysSignedOut(words)).toBe(true);
    expect(isSignedOutResult(resultLine(true, words))).toBe(true);
  });

  it.each([
    "You've hit your weekly limit · resets Dec 28 at 9am",
    "Claude Code can't use your Claude subscription, usually because a payment is past due",
    "API Error: 529 overloaded",
    "The app's login page is broken: failed to authenticate the test user",
    "exit 1",
    "",
  ])("leaves alone: %s", (words) => {
    expect(isSignedOutResult(resultLine(true, words))).toBe(false);
  });

  it("isn't fooled by a good answer that quotes the words, or by a line it can't read", () => {
    expect(isSignedOutResult(resultLine(false, TIME_LIMIT))).toBe(false);
    expect(isSignedOutResult('{"type":"result"')).toBe(false);
    expect(isSignedOutResult("null")).toBe(false);
    expect(isSignedOutResult(null)).toBe(false);
  });
});

describe("whether the hub is signed out now", () => {
  it("H10: says so only while the newest finished run failed this way", () => {
    const data = temporaryFolder();
    expect(signedOutNow(data, NOW)).toBeNull();
    ended(data, 90, "ok");
    ended(data, 60, "failed", TIME_LIMIT);
    ended(data, 40, "failed", TIME_LIMIT);
    const out = { since: minutesAgo(60).toISOString(), lastAt: minutesAgo(40).toISOString() };
    expect(signedOutNow(data, NOW)).toEqual(out);
    ended(data, 30, "stopped");
    expect(signedOutNow(data, NOW)).toEqual(out);
    ended(data, 20, "ok");
    expect(signedOutNow(data, NOW)).toBeNull();
  });

  it("hears the runs that never reach the hub log, and writes only when they change something", () => {
    const data = temporaryFolder();
    const log = join(data, "claude-login.jsonl");
    noteLoginOf(data, resultLine(false, "Fine."), minutesAgo(50));
    noteLoginOf(data, null, minutesAgo(49));
    noteLoginOf(data, "not json", minutesAgo(49));
    expect(existsSync(log)).toBe(false);
    noteLoginOf(data, resultLine(true, TIME_LIMIT), minutesAgo(40));
    expect(signedOutNow(data, NOW)?.since).toBe(minutesAgo(40).toISOString());
    noteLoginOf(data, resultLine(true, "API Error: 529 overloaded"), minutesAgo(35));
    expect(signedOutNow(data, NOW)).not.toBeNull();
    noteLoginOf(data, resultLine(false, "Fine."), minutesAgo(30));
    noteLoginOf(data, resultLine(false, "Fine."), minutesAgo(20));
    expect(signedOutNow(data, NOW)).toBeNull();
    expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("is told once per sign-out, even after a restart, and again for the next one", () => {
    const data = temporaryFolder();
    const first = { since: minutesAgo(60).toISOString(), lastAt: minutesAgo(60).toISOString() };
    expect(shouldTellSignedOut(data, first, minutesAgo(59))).toBe(true);
    expect(shouldTellSignedOut(data, { ...first, lastAt: minutesAgo(10).toISOString() }, minutesAgo(9))).toBe(false);
    expect(shouldTellSignedOut(data, { since: minutesAgo(5).toISOString(), lastAt: minutesAgo(5).toISOString() }, minutesAgo(4))).toBe(true);
    expect(shouldTellSignedOut(join(data, "missing"), first, NOW)).toBe(false);
  });
});

describe("the crew clock while signed out", () => {
  const never = (): never => {
    throw new Error("the status was asked for nothing");
  };

  it("never asks for the status while the login works", () => {
    const data = temporaryFolder();
    ended(data, 10, "ok");
    expect(signedOutPause(data, NOW, never)).toBeNull();
  });

  it("waits while the status says signed out, and goes on as soon as it says signed in", () => {
    const data = temporaryFolder();
    ended(data, 120, "failed", TIME_LIMIT);
    expect(signedOutPause(data, minutesAgo(10), () => false)).toBe(SIGNED_OUT_WORDS);
    expect(signedOutPause(data, minutesAgo(5), () => true)).toBeNull();
  });

  it("doesn't believe a status that says signed in while runs keep failing: one try an hour", () => {
    const data = temporaryFolder();
    ended(data, 30, "failed", TIME_LIMIT);
    expect(signedOutPause(data, NOW, () => true)).toBe(SIGNED_OUT_WORDS);
    expect(signedOutPause(data, NOW, () => null)).toBe(SIGNED_OUT_WORDS);
    const later = new Date(minutesAgo(30).getTime() + SIGNED_OUT_RETRY_MS);
    expect(signedOutPause(data, later, () => true)).toBeNull();
    expect(signedOutPause(data, later, () => false)).toBe(SIGNED_OUT_WORDS);
  });

  it("goes back to waiting when the try after a sign-in fails too", () => {
    const data = temporaryFolder();
    ended(data, 60, "failed", TIME_LIMIT);
    signedOutPause(data, minutesAgo(20), () => false);
    ended(data, 10, "failed", TIME_LIMIT);
    expect(signedOutPause(data, NOW, () => true)).toBe(SIGNED_OUT_WORDS);
  });

  it("a whole tick starts nothing and only asks for the status", () => {
    const hub = writeFakeHub(temporaryFolder(), join(import.meta.dirname, "fake-claude.mjs"));
    const environment = { ...process.env, ...hub.environment };
    const home = hub.environment.CLAUDE_CONFIG_DIR;
    const data = join(hub.root, "data");
    writeFileSync(join(home, "signed-out"), "");
    expect(claudeSaysSignedIn(environment)).toBe(false);
    appendFileSync(join(data, "hub-log.jsonl"), `${JSON.stringify({ at: new Date(Date.now() - 2 * SIGNED_OUT_RETRY_MS).toISOString(), kind: "run_finished", outcome: "failed", error: TIME_LIMIT })}\n`);
    const cwd = join(hub.root, "empty");
    mkdirSync(cwd);
    const scripts = join(import.meta.dirname, "..", "..", "scripts", "hub");
    const tick = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", join(scripts, "find-typescript.ts"), join(scripts, "crew-clock.ts")], { cwd, env: environment, encoding: "utf8" });
    expect(tick.stdout, tick.stderr).toContain(JSON.stringify({ outcome: "resting", words: SIGNED_OUT_WORDS }));
    const calls = readFileSync(join(home, "fake-calls.jsonl"), "utf8").trim().split("\n").map((line) => (JSON.parse(line) as { args: string[] }).args.join(" "));
    expect(new Set(calls)).toEqual(new Set(["auth status"]));
    rmSync(join(home, "signed-out"));
    expect(claudeSaysSignedIn(environment)).toBe(true);
  }, 30_000);
});
