import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decideCommandFor } from "../../widget/ask.js";
import { REFRESH_EVERY_MS, WIDGET_FOLDER_NAME,
  FRESH_PREFIX, installWidget, widgetCommand, widgetDecideCommand, widgetHousesCommand, widgetChatCommand, widgetRestartCommand, widgetRunCommand } from "../../widget/install";

// Inside the repo's git-ignored test output, so a test run writes nothing anywhere else.
const SCRATCH = join(import.meta.dirname, "..", "..", "test-results");
const temporaryFolders: string[] = [];

function temporaryFolder(): string {
  mkdirSync(SCRATCH, { recursive: true });
  const folder = mkdtempSync(join(SCRATCH, "widget-install-"));
  temporaryFolders.push(folder);
  return folder;
}

/** A stand-in repo with a built widget package, and an empty widgets folder next to it. */
function setUp(): { repo: string; widgetsFolder: string } {
  const folder = temporaryFolder();
  const repo = join(folder, "it's the repo");
  mkdirSync(join(repo, "dist", "widget"), { recursive: true });
  writeFileSync(join(repo, "dist", "widget", "index.js"), "export {};\n");
  mkdirSync(join(repo, "widget", "sounds"), { recursive: true });
  writeFileSync(join(repo, "widget", "sounds", "reply.wav"), "RIFF");
  const widgetsFolder = join(folder, "widgets");
  mkdirSync(widgetsFolder);
  return { repo, widgetsFolder };
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the widget install command", () => {
  it("writes one small widget that points back at the repo, and nothing else", () => {
    const { repo, widgetsFolder } = setUp();

    const widgetFolder = installWidget({ widgetsFolder, repo, nodeFolder: "/opt/node/bin" });

    expect(widgetFolder).toBe(join(widgetsFolder, WIDGET_FOLDER_NAME));
    expect(readdirSync(widgetsFolder)).toEqual([WIDGET_FOLDER_NAME]);
    expect(readdirSync(widgetFolder).sort()).toEqual(["index.jsx", "lib"]);
    const libNames = readdirSync(join(widgetFolder, "lib")).sort();
    const fresh = libNames.filter((name) => name.startsWith(FRESH_PREFIX));
    expect(fresh).toHaveLength(1);
    expect(readlinkSync(join(widgetFolder, "lib", fresh[0]))).toBe(".");
    expect(libNames.filter((name) => !fresh.includes(name))).toEqual(["approval-popup.js", "ask.js", "camera.js", "chat.js", "float.js", "ledger.js", "mailbox.js", "make-space.js", "place.js", "qr.js", "run.js", "sounds", "sounds.js", "street.js", "typing-pulse.js", "village"]);
    expect(readlinkSync(join(widgetFolder, "lib", "float.js"))).toBe(join(repo, "widget", "float.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "ask.js"))).toBe(join(repo, "widget", "ask.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "run.js"))).toBe(join(repo, "widget", "run.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "place.js"))).toBe(join(repo, "widget", "place.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "ledger.js"))).toBe(join(repo, "widget", "ledger.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "street.js"))).toBe(join(repo, "widget", "street.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "chat.js"))).toBe(join(repo, "widget", "chat.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "sounds.js"))).toBe(join(repo, "widget", "sounds.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "sounds"))).toBe(join(repo, "widget", "sounds"));
    expect(readlinkSync(join(widgetFolder, "lib", "village"))).toBe(join(repo, "dist", "widget"));

    const widget = readFileSync(join(widgetFolder, "index.jsx"), "utf8");
    expect(widget).toContain(`export const command = ${JSON.stringify(widgetCommand(repo, "/opt/node/bin"))};`);
    expect(widget).toContain(`export const refreshFrequency = ${REFRESH_EVERY_MS};`);
    expect(widget).toContain(`"/${WIDGET_FOLDER_NAME}/lib/${fresh[0]}"`);
    expect(widget).toContain(`const DECIDE_COMMAND = ${JSON.stringify(widgetDecideCommand(repo, "/opt/node/bin"))};`);
    expect(widget).toContain(`const RUN_COMMAND = ${JSON.stringify(widgetRunCommand(repo, "/opt/node/bin"))};`);
    expect(widget).toContain(`const HOUSES_COMMAND = ${JSON.stringify(widgetHousesCommand(repo, "/opt/node/bin"))};`);
    expect(widget).toContain(`const CHAT_COMMAND = ${JSON.stringify(widgetChatCommand(repo, "/opt/node/bin"))};`);
    expect(widget).toContain(`const RESTART_COMMAND = ${JSON.stringify(widgetRestartCommand(repo, "/opt/node/bin"))};`);
    expect(widget).toContain("restartCommand: RESTART_COMMAND");
    const soundsFolder = join(widgetFolder, "lib", fresh[0], "sounds");
    expect(widget).toContain(`const SOUNDS_FOLDER = ${JSON.stringify(soundsFolder)};`);
    expect(widget).toContain("soundsFolder: SOUNDS_FOLDER");
    // afplay gets this path from the shell, so it has to reach the repo's file through the fresh link.
    expect(readFileSync(join(soundsFolder, "reply.wav"), "utf8")).toBe("RIFF");
    expect(widget).toContain(`import { React, run } from "uebersicht";`);
  });

  it("drops links to widget files a later version deleted, so a reinstall never loads old code", () => {
    const { repo, widgetsFolder } = setUp();
    const widgetFolder = installWidget({ widgetsFolder, repo, nodeFolder: "/opt/node/bin" });
    writeFileSync(join(widgetFolder, "lib", "desk.js"), "old");

    installWidget({ widgetsFolder, repo, nodeFolder: "/opt/node/bin" });

    expect(readdirSync(join(widgetFolder, "lib"))).not.toContain("desk.js");
    expect(readdirSync(join(widgetFolder, "lib")).filter((name) => name.startsWith(FRESH_PREFIX))).toHaveLength(1);
  });

  it("restarts by reinstalling from the repo", () => {
    expect(widgetRestartCommand("/r", "/opt/node/bin")).toBe(`export PATH='/opt/node/bin':"$PATH"; cd '/r' && npm run --silent widget:install`);
  });

  it("hands a decision to npm run hub:decide exactly as the button sent it, whatever the note says", () => {
    const { repo } = setUp();
    const request = { project: "approval-desk", lineId: "7", choice: "reject", note: `it's "$(rm -rf ~)" \`no\` €; done\nnext` };
    const command = decideCommandFor(widgetDecideCommand(repo, "/opt/node/bin"), request);

    expect(command).toContain("npm run --silent hub:decide -- '");
    // The shell hands the one argument over untouched: nothing in the note runs.
    const seen = execFileSync("/bin/sh", ["-c", command.replace(/ && npm run --silent hub:decide --/, ' && printf "%s" ')], {
      encoding: "utf8",
    });
    expect(JSON.parse(seen)).toEqual(request);
  });

  it("runs the refresh in one node process from the repo, without npm, even with a quote in its path", () => {
    const { repo } = setUp();
    const command = widgetCommand(repo, "/opt/node/bin");

    expect(command).not.toContain("npm");
    expect(command).toContain("'/opt/node/bin/node' ");
    expect(command.endsWith("--import ./scripts/hub/find-typescript.ts scripts/hub/refresh.ts")).toBe(true);
    // The shell sees the path exactly as it is.
    const seen = execFileSync("/bin/sh", ["-c", command.replace(/ && .*$/, " && pwd -P")], { encoding: "utf8" });
    expect(seen.trim().endsWith("it's the repo")).toBe(true);
  });

  it("refreshes every 20 seconds", () => {
    expect(REFRESH_EVERY_MS).toBe(20000);
  });

  it("can be run again to update the widget", () => {
    const { repo, widgetsFolder } = setUp();
    installWidget({ widgetsFolder, repo, nodeFolder: "/old/node" });

    const widgetFolder = installWidget({ widgetsFolder, repo, nodeFolder: "/new/node" });

    expect(readFileSync(join(widgetFolder, "index.jsx"), "utf8")).toContain("/new/node");
    expect(readlinkSync(join(widgetFolder, "lib", "village"))).toBe(join(repo, "dist", "widget"));
  });

  it("refuses, and writes nothing, before the drawing code is built", () => {
    const { repo, widgetsFolder } = setUp();
    rmSync(join(repo, "dist"), { recursive: true });

    expect(() => installWidget({ widgetsFolder, repo })).toThrow(/npm run build:widget/);
    expect(existsSync(join(widgetsFolder, WIDGET_FOLDER_NAME))).toBe(false);
  });
});
