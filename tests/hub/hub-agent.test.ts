import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  HUB_AGENT_LABEL,
  currentLiveOf,
  hubAgentFileOf,
  installHubAgent,
  liveFolderOf,
  logRollScriptOf,
  pinLiveCopy,
  pruneLiveCopies,
  uninstallHubAgent,
  type CommandRun,
} from "../../scripts/hub/hub-agent";

const SERVED = "keanis-macbook-air.taild279d5.ts.net";
const temporaryFolders: string[] = [];
// A stand-in git repo with the real package.json, so the test never writes into the real data folder.
const repo = mkdtempSync(join(tmpdir(), "agent-hub-repo-"));
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], { encoding: "utf8" }).trim();
copyFileSync(resolve(import.meta.dirname, "../../package.json"), join(repo, "package.json"));
git("init", "--quiet");
git("add", "package.json");
git("commit", "--quiet", "-m", "first");
const firstSha = git("rev-parse", "HEAD");
const live = mkdtempSync(join(tmpdir(), "agent-hub-live-"));

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(live, { recursive: true, force: true });
});

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function fakeDoors(ok = true) {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-launch-"));
  temporaryFolders.push(folder);
  const calls: string[][] = [];
  const run: CommandRun = (program, args) => {
    calls.push([program, ...args]);
    return { ok, output: "" };
  };
  return { folder, uid: 501, run, calls };
}

const place = { repo, live, nodePath: "/opt/node/bin/node", servedName: SERVED, path: "/usr/local/bin:/usr/bin" };

describe("the hub's launchd agent (step 74)", () => {
  it("writes a valid plist that keeps a loopback hub up, into the folder it's given", () => {
    const doors = fakeDoors();
    const outcome = installHubAgent({ ...place, notifier: "terminal-notifier" }, doors);
    expect(outcome.done).toBe(true);
    const file = hubAgentFileOf(doors.folder);
    const plist = readFileSync(file, "utf8");
    if (process.platform === "darwin") execFileSync("plutil", ["-lint", "-s", file]);
    const args = [...plist.matchAll(/<string>([^<]*)<\/string>/g)].map((match) => match[1]);
    expect(args).toContain(HUB_AGENT_LABEL);
    expect(args.slice(1, 3)).toEqual(["/bin/sh", "-c"]);
    expect(args[3]).toContain(join(repo, "data", "phone-hub.log"));
    expect(args.slice(4, 6)).toEqual(["phone-hub", "/opt/node/bin/node"]);
    expect(args).toContain("scripts/hub/phone-server.ts");
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect([after("--host"), after("--served-name"), after("--preview-port")]).toEqual(["127.0.0.1", SERVED, "4181"]);
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
    expect(plist).toMatch(new RegExp(`<key>WorkingDirectory</key>\\s*<string>${currentLiveOf(live)}</string>`));
    expect(plist).not.toContain("StandardOutPath");
    expect(plist).toContain("<string>/opt/node/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>");
    expect(plist).toMatch(/<key>HUB_NOTIFIER<\/key>\s*<string>terminal-notifier<\/string>/);
    expect(doors.calls).toEqual([
      ["launchctl", "bootout", `gui/501/${HUB_AGENT_LABEL}`],
      ["launchctl", "bootstrap", "gui/501", file],
    ]);
    expect(outcome.ran).toHaveLength(2);
  });

  it("leaves HUB_NOTIFIER out when it isn't set", () => {
    const doors = fakeDoors();
    installHubAgent(place, doors);
    expect(readFileSync(hubAgentFileOf(doors.folder), "utf8")).not.toContain("HUB_NOTIFIER");
  });

  it("refuses a name that isn't a tailnet one, or a bad preview port, and writes nothing", () => {
    for (const servedName of ["evil.example", "0.0.0.0", "mac.ts.net.evil.com", ""]) {
      const doors = fakeDoors();
      expect(installHubAgent({ ...place, servedName }, doors).done, servedName).toBe(false);
      expect(existsSync(hubAgentFileOf(doors.folder))).toBe(false);
      expect(doors.calls).toEqual([]);
    }
    for (const previewPort of [80, 4180]) {
      const doors = fakeDoors();
      expect(installHubAgent({ ...place, previewPort }, doors).done).toBe(false);
      expect(doors.calls).toEqual([]);
    }
  });

  it("refuses a ref that isn't a commit, and writes nothing", () => {
    const doors = fakeDoors();
    const outcome = installHubAgent({ ...place, ref: "no-such-branch" }, doors);
    expect(outcome.done).toBe(false);
    expect(outcome.said[0]).toContain("no-such-branch");
    expect(existsSync(hubAgentFileOf(doors.folder))).toBe(false);
    expect(doors.calls).toEqual([]);
  });

  it("uninstalls by booting it out and sending the plist to the Trash, never deleting it itself", () => {
    const doors = fakeDoors();
    installHubAgent(place, doors);
    doors.calls.length = 0;
    const outcome = uninstallHubAgent(doors);
    const file = hubAgentFileOf(doors.folder);
    expect(outcome.done).toBe(true);
    expect(doors.calls).toEqual([
      ["launchctl", "bootout", `gui/501/${HUB_AGENT_LABEL}`],
      ["osascript", "-e", `tell application "Finder" to delete POSIX file ${JSON.stringify(file)}`],
    ]);
    expect(existsSync(file)).toBe(true);
  });
});

describe("the hub's pinned copy", () => {
  it("copies only the committed files of the ref, sharing data, private and node_modules with the repo", () => {
    const pinLive = mkdtempSync(join(tmpdir(), "agent-hub-live-"));
    temporaryFolders.push(pinLive);
    writeFileSync(join(repo, "half-built.ts"), "not committed");
    try {
      const pinned = pinLiveCopy(repo, "HEAD", pinLive);
      expect(pinned).toEqual({ sha: firstSha, folder: join(pinLive, firstSha) });
      expect(existsSync(join(pinned.folder, "package.json"))).toBe(true);
      expect(existsSync(join(pinned.folder, "half-built.ts"))).toBe(false);
      expect(existsSync(join(pinned.folder, ".git"))).toBe(false);
      for (const name of ["node_modules", "data", "private"]) expect(readlinkSync(join(pinned.folder, name))).toBe(join(repo, name));
      expect(realpathSync(currentLiveOf(pinLive))).toBe(realpathSync(pinned.folder));
      expect(existsSync(`${pinned.folder}.tar`)).toBe(false);
      // Pinning the same commit again reuses the copy.
      expect(pinLiveCopy(repo, firstSha, pinLive)).toEqual(pinned);
    } finally {
      rmSync(join(repo, "half-built.ts"));
    }
  });

  it("switches current to a newer commit and keeps the older copy to switch back to", () => {
    const pinLive = mkdtempSync(join(tmpdir(), "agent-hub-live-"));
    temporaryFolders.push(pinLive);
    pinLiveCopy(repo, firstSha, pinLive);
    writeFileSync(join(repo, "next.ts"), "export {};\n");
    git("add", "next.ts");
    git("commit", "--quiet", "-m", "next");
    const next = pinLiveCopy(repo, "HEAD", pinLive);
    expect(next.sha).not.toBe(firstSha);
    expect(readlinkSync(currentLiveOf(pinLive))).toBe(next.sha);
    expect(existsSync(join(next.folder, "next.ts"))).toBe(true);
    expect(existsSync(join(pinLive, firstSha, "package.json"))).toBe(true);
    expect(readlinkSync(currentLiveOf(pinLive))).toBe(pinLiveCopy(repo, next.sha, pinLive).sha);
  });

  it("lives in the repo's own .live folder by default", () => {
    expect(liveFolderOf(repo)).toBe(join(repo, ".live"));
  });

  it("keeps the current copy and the two newest others, and never follows a copy's links into the repo", () => {
    const pinLive = mkdtempSync(join(tmpdir(), "agent-hub-live-"));
    temporaryFolders.push(pinLive);
    const shas = ["a", "b", "c", "d", "e"].map((letter) => letter.repeat(40));
    shas.forEach((sha, age) => {
      mkdirSync(join(pinLive, sha));
      utimesSync(join(pinLive, sha), 1000 + age, 1000 + age);
    });
    mkdirSync(join(repo, "data"), { recursive: true });
    writeFileSync(join(repo, "data", "keep.txt"), "the record");
    const shared = (sha: string) => {
      const link = join(pinLive, sha, "data");
      execFileSync("ln", ["-s", join(repo, "data"), link]);
    };
    shared(shas[0]);
    // The oldest is current: it stays, as do d and e; b and c go.
    expect(pruneLiveCopies(pinLive, shas[0]).sort()).toEqual([shas[1], shas[2]]);
    expect(readdirSync(pinLive).sort()).toEqual([shas[0], shas[3], shas[4]]);
    pruneLiveCopies(pinLive, shas[3], 0);
    expect(readdirSync(pinLive)).toEqual([shas[3]]);
    expect(readFileSync(join(repo, "data", "keep.txt"), "utf8")).toBe("the record");
  });
});

describe("the hub's log roll on start", () => {
  const runScript = (log: string) => execFileSync("/bin/sh", ["-c", logRollScriptOf(log, 10, 3), "phone-hub", "echo", "started"]);

  it("leaves a small log in place and adds the hub's output to it", () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-hub-log-"));
    temporaryFolders.push(folder);
    const log = join(folder, "it's phone-hub.log");
    writeFileSync(log, "small\n");
    runScript(log);
    expect(readFileSync(log, "utf8")).toBe("small\nstarted\n");
    expect(existsSync(`${log}.1`)).toBe(false);
  });

  it("rolls a log over the cap to .1, keeping three, and starts a fresh one", () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-hub-log-"));
    temporaryFolders.push(folder);
    const log = join(folder, "phone-hub.log");
    writeFileSync(log, "big log over the cap\n");
    for (const n of [1, 2, 3]) writeFileSync(`${log}.${n}`, `old ${n}\n`);
    runScript(log);
    expect(readFileSync(log, "utf8")).toBe("started\n");
    expect([1, 2, 3].map((n) => readFileSync(`${log}.${n}`, "utf8"))).toEqual(["big log over the cap\n", "old 1\n", "old 2\n"]);
    expect(existsSync(`${log}.4`)).toBe(false);
  });
});
