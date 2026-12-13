import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { HUB_AGENT_LABEL, hubAgentFileOf, installHubAgent, uninstallHubAgent, type CommandRun } from "../../scripts/hub/hub-agent";

const SERVED = "keanis-macbook-air.taild279d5.ts.net";
const temporaryFolders: string[] = [];
// A stand-in repo with the real package.json, so the test never writes into the real data folder.
const repo = mkdtempSync(join(tmpdir(), "agent-hub-repo-"));
copyFileSync(resolve(import.meta.dirname, "../../package.json"), join(repo, "package.json"));

afterAll(() => rmSync(repo, { recursive: true, force: true }));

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

const place = { repo, nodePath: "/opt/node/bin/node", servedName: SERVED, path: "/usr/local/bin:/usr/bin" };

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
    expect(args[1]).toBe("/opt/node/bin/node");
    expect(args).toContain("scripts/hub/phone-server.ts");
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect([after("--host"), after("--served-name"), after("--preview-port")]).toEqual(["127.0.0.1", SERVED, "4181"]);
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
    expect(plist).toContain(`<string>${repo}</string>`);
    expect(plist).toContain(`<string>${join(repo, "data", "phone-hub.log")}</string>`);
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
